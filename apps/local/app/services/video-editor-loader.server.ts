import type { DB } from "@/db/schema";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import {
  orderChapterGoalOptions,
  planChapters,
  toChapterGoalOption,
} from "@/services/chapter-learning-goal-warnings";
import { animaticLinesOfTimeline } from "@/services/animatic-lines.server";
import {
  readAnimaticClipMockupFiles,
  type AnimaticRowFiles,
} from "@/services/animatic-clip-mockup-files.server";
import { lastPassedCalibrationNow } from "@/services/av-calibration.server";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { OverlayOperationsService } from "@/services/db-overlay-operations.server";
import { JobOperationsService } from "@cvm/core/services/db-job-operations.server";
import { findClipsWithMissingFootage } from "@/services/clip-source-files.server";
import { previewGainsForClips } from "@/services/preview-gains.server";
import { enqueueJob, JOB_KIND_SPECS } from "../../sidecar/job-specs";
import {
  readStorageRootsSync,
  storageRootsConfig,
} from "@/services/storage-roots";
import { toClipOverlay } from "@/features/video-editor/clip-overlay-row";
import { listVideoFiles, videoFilesDirectory } from "@/services/video-files";
import { existsOnStorage } from "@/packages/storage/server";
import {
  readTimeline,
  type TimelineClipMockup,
  type TimelineItem,
} from "@/services/db-timeline.server";
import type { TimelineEntry } from "@cvm/core/lib/timeline";
import { DrizzleService } from "@/services/drizzle-service.server";
import { Effect } from "effect";
import path from "node:path";

export type FileMetadata = {
  path: string;
  size: number;
  defaultEnabled: boolean;
};

const loadVideoEditorFsData = (opts: { lineageId: string }) =>
  Effect.gen(function* () {
    const videoDir = videoFilesDirectory(opts.lineageId);
    // On an Offline Storage Root, neither is there: the page still renders.
    const roots = readStorageRootsSync();
    const [hasExplainerFolder, dirExists] = yield* Effect.all([
      existsOnStorage(path.join(videoDir, "explainer"), roots),
      existsOnStorage(videoDir, roots),
    ]);

    const files: FileMetadata[] = dirExists
      ? yield* listVideoFiles(opts.lineageId)
      : [];
    const standaloneFiles: Array<{ path: string }> = files.map((f) => ({
      path: f.path,
    }));

    return { hasExplainerFolder, standaloneFiles, files };
  });

const timelineWithRows = <
  C extends { id: string; order: string },
  Ch extends { id: string; order: string },
>(
  timeline: readonly TimelineItem[],
  clips: readonly C[],
  chapters: readonly Ch[]
) => {
  const clipById = new Map(clips.map((clip) => [clip.id, clip]));
  const chapterById = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  return timeline.flatMap(
    (item): TimelineEntry<C, Ch, TimelineClipMockup>[] => {
      if (item.type === "clipMockup") return [item];
      if (item.type === "chapter") {
        const chapter = chapterById.get(item.data.id);
        return chapter
          ? [{ type: "chapter", order: item.order, data: chapter }]
          : [];
      }
      const clip = clipById.get(item.data.id);
      return clip ? [{ type: "clip", order: item.order, data: clip }] : [];
    }
  );
};

/**
 * Everything the video editor's wiring (`useVideoEditorWiring`) needs for one
 * Video. The edit route loads it, and so may any other route that mounts the
 * editor's context and recording wiring in a layout of its own.
 */
export const loadVideoEditor = (videoId: string) =>
  Effect.gen(function* () {
    const videoOps = yield* VideoOperationsService;
    const clipOps = yield* ClipOperationsService;
    const overlayOps = yield* OverlayOperationsService;
    const jobOps = yield* JobOperationsService;
    // Read before the Clips: every Job Event up to here is in them (a
    // Clip's row is written before its event), so the editor applies only
    // the transcription events after it (the clip reducer's `jobEventCursor`).
    const jobEventCursor = yield* jobOps.latestJobEventId();
    const video = yield* videoOps.getVideoWithClipsById(videoId);

    const timeline = yield* readTimeline(yield* DrizzleService, videoId);

    const animatic = yield* animaticLinesOfTimeline(videoId, timeline);

    const timelineClipMockups = timeline.flatMap((item) =>
      item.type === "clipMockup" ? [item.data] : []
    );
    const clipMockupFileRows = yield* readAnimaticClipMockupFiles(
      video.lineageId,
      timelineClipMockups
    );
    const clipMockupFiles: Record<string, AnimaticRowFiles> =
      Object.fromEntries(
        timelineClipMockups.flatMap((row, index) => {
          const files = clipMockupFileRows[index];
          return files ? [[row.id, files] as const] : [];
        })
      );

    // Overlays anchored to this Video's Clips, for the in-editor overlay
    // preview (a read — the Overlay itself is authored only via `cvm
    // overlay`). `null` asks for the whole Video, not one Clip.
    const overlayRows = yield* overlayOps.listOverlaysByVideoId(videoId, null);
    const overlays = overlayRows.map(toClipOverlay);

    const referenceCandidates = video.lesson
      ? yield* videoOps.getReferenceVideoCandidates({
          lessonId: video.lesson.id,
          excludeVideoId: video.id,
        })
      : [];

    // Shown in place of the player: "Footage not found (E: offline?)".
    const roots = yield* storageRootsConfig;
    const footageNotFound = yield* findClipsWithMissingFootage(
      video.clips,
      roots
    );

    // The gain the preview adds to each Clip (#2719), from its file's
    // measured loudness. Files not yet measured are measured in the Sidecar
    // and count from the editor's next load; failing to ask leaves them on
    // the fallback gain, and the editor opens anyway.
    const previewGains = yield* previewGainsForClips(video.clips, roots);
    if (previewGains.toMeasure.length > 0) {
      yield* enqueueJob({
        id: null,
        kind: "measure-preview-loudness",
        title: "Measure preview loudness",
        params: { files: previewGains.toMeasure },
        subject: { type: "video", id: videoId },
        attemptsSpent: 0,
        dependsOn: null,
        registry: JOB_KIND_SPECS,
      }).pipe(
        Effect.catchAll((error) =>
          Effect.logWarning("preview loudness: could not enqueue", {
            videoId,
            error,
          })
        )
      );
    }

    const chapterRows = video.chapters as DB.Chapter[];
    const sortedItems = timelineWithRows(timeline, video.clips, chapterRows);

    const planLesson = video.lesson;
    const chapterPlan = planLesson
      ? yield* Effect.gen(function* () {
          const learningGoalOps = yield* LearningGoalOperationsService;
          const goals = orderChapterGoalOptions(
            yield* learningGoalOps.listLearningGoalsByVersionId(
              planLesson.section.commitId
            ),
            planLesson.id
          );
          const goalIdsByChapter = yield* clipOps.listChapterLearningGoalIds(
            chapterRows.map((chapter) => chapter.id)
          );
          const planned = planChapters(
            {
              clips: video.clips,
              chapters: chapterRows.map((chapter) => ({
                id: chapter.id,
                name: chapter.name,
                learningGoalIds: goalIdsByChapter[chapter.id] ?? [],
              })),
            },
            new Set(goals.map((goal) => goal.id))
          );
          return {
            videoLessonId: planLesson.id,
            learningGoals: goals.map(toChapterGoalOption),
            chapters: Object.fromEntries(
              planned.map((chapter) => [chapter.id, chapter])
            ),
          };
        })
      : null;

    const lesson = video.lesson;
    // The Old Script is loaded on demand by the Setup Instructions tab: the
    // editor only needs to know one exists (to enable the Copy Video modal's
    // "Copy old script"), and its text can be long.
    const { clips: _clips, chapters: _chapters, script, ...slimVideo } = video;
    const hasScript = script != null && script !== "";

    // Clips transcribed before Transcript Words existed are never backfilled
    // (#1567), so the editor warns and offers a re-transcribe pass. It seeds
    // its clip state with these ids and decides the warning itself, since
    // only it knows which Clips are being transcribed right now.
    const clipIdsWithTranscriptWords =
      yield* clipOps.listClipIdsWithTranscriptWords(videoId);

    const whiteNoiseAssetPath = path.join(
      process.cwd(),
      "assets",
      "effects",
      "white-noise.mp4"
    );

    // Not yielded: the route runs it into a promise and streams the page
    // ahead of it (`VideoEditorLoaderData`).
    const fsData = loadVideoEditorFsData({ lineageId: video.lineageId });

    // The Suggestions tab's "Previous video" source: the transcripts of the
    // Video before this one in course order. Failing leaves it empty, and
    // the editor opens anyway.
    const previousVideoClips = yield* Effect.gen(function* () {
      const previousVideoId = yield* videoOps.getPreviousVideoId(video);
      if (!previousVideoId) return [];
      const previous = yield* videoOps.getVideoWithClipsById(previousVideoId);
      return previous.clips
        .map((clip) => clip.text.trim())
        .filter((text) => text.length > 0);
    }).pipe(Effect.orElseSucceed((): string[] => []));

    return {
      video: slimVideo,
      previousVideoClips,
      hasScript,
      clipIdsWithTranscriptWords,
      jobEventCursor,
      items: sortedItems,
      waveformData: undefined,
      videoCount: lesson?.videos.length ?? 1,
      whiteNoiseAssetPath,
      fsData,
      referenceCandidates,
      animatic,
      clipMockupFiles,
      chapterPlan,
      overlays,
      footageNotFound,
      previewGainDb: previewGains.gainDbByClipId,
      lastPassedCalibration: yield* lastPassedCalibrationNow,
      checkedAtMs: Date.now(),
    };
  });

/**
 * What a route's loader returns: `loadVideoEditor`'s data with its Video
 * Files read started, as a promise the page renders ahead of. The run belongs
 * to the route, its Effect boundary.
 */
export type VideoEditorLoaderData = Omit<
  Effect.Effect.Success<ReturnType<typeof loadVideoEditor>>,
  "fsData"
> & {
  fsData: Promise<
    Effect.Effect.Success<ReturnType<typeof loadVideoEditorFsData>>
  >;
};
