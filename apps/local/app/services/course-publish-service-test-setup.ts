/**
 * Shared test setup for CoursePublishService publish tests.
 *
 * The world it builds is real in almost every respect — real PGlite database
 * with the real schema, real Drizzle query layer, real operations services,
 * real filesystem in a temp directory, real publish logic, real Dropbox auth
 * code path against a seeded auth row — with exactly two fakes: the video
 * processing service (so no encoding occurs) and global fetch (the in-memory
 * Dropbox fake).
 *
 * The fake renderer can be steered per run — see `renderBytes` and
 * `renderDurationInSeconds` — because the interesting Publish defects are about
 * what a renderer PRODUCED, not about what it was asked for.
 */

import { afterEach, beforeAll } from "vitest";
import { SidecarContextTest } from "./sidecar-context";
import { ConfigProvider, Effect, Layer } from "effect";
import { NodeContext } from "@effect/platform-node";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import {
  createFakeDropbox,
  FAKE_ACCESS_TOKEN,
  fastCopyBatchPolls,
} from "@/test-utils/fake-dropbox";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { LinkAuthOperationsService } from "@/services/db-link-auth-operations.server";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { VideoExportService } from "@/services/video-export-service";
import { CoursePublishService } from "@/services/course-publish-service";
import { computeExportHash, type ExportClip } from "@/services/export-hash";
import { SOUND_FAKE_EXPORT_DURATION_IN_SECONDS } from "@/test-utils/fake-video-processing";
import { createFakeOverlayRenderCache } from "@/test-utils/fake-overlay-render-cache";
import { createFakeVideoEditorLogger } from "@/test-utils/fake-video-editor-logger";
import {
  clips as clipsTable,
  chapters as chaptersTable,
  videos as videosTable,
  recordingSessions as recordingSessionsTable,
  recordingSessionSceneEvents as recordingSessionSceneEventsTable,
  dropboxAuth,
  lessons as lessonsTable,
  sections as sectionsTable,
  commits as commitsTable,
} from "@/db/schema";
import { and, eq } from "drizzle-orm";
import type { ClipComposite } from "@/packages/clip-source";
import { bundleReaders } from "./course-publish-dropbox-upload-test-setup";
import { EXPORT_HASH_RENAME_MARKER } from "./export-hash-rename";
import { assertUnder } from "./assert-under";
import { nowMs, toDate } from "@/packages/clock";
import { ActingUser } from "@cvm/core/services/acting-user";
import { onFixtureBranch, landOnMain } from "@/test-utils/fixture-branch";

export let testDb: TestDb;
export let finishedVideosDir: string;
export let fakeDropbox: ReturnType<typeof createFakeDropbox>;

export const DROPBOX_REMOTE_PATH = "/Courses";

export { isVideoUploadRequest } from "./course-publish-dropbox-upload-test-setup";
export const {
  remoteBundleVideoPaths,
  remoteBundleDirs,
  receiptManifest,
  videoUploadCount,
  copyBatchCount,
} = bundleReaders(() => fakeDropbox);

/** What the fake renderer writes when a test does not say otherwise. */
export const landDraft = (
  courseId: string,
  name: string = "v1",
  description: string = ""
) =>
  Effect.gen(function* () {
    const versionOps = yield* CommitOperationsService;
    const { commit } = yield* onFixtureBranch(
      versionOps.commitDraft({
        courseId,
        message: description === "" ? name : `${name}\n\n${description}`,
      })
    );
    yield* Effect.promise(() => landOnMain(testDb, courseId, commit.id));
    return commit.id;
  });

export const DEFAULT_RENDERED_BYTES = "dummy-video-content";

/** One run of the fake renderer, as seen by the test that is steering it. */
export type FakeRenderRun = {
  videoId: string;
  exportedVideoId: string;
  /** 1 on this Video's first export, 2 on its next, and so on. */
  runNumber: number;
  /** Each Clip's composite as the renderer was asked for it (null: OBS). */
  composites: ReadonlyArray<ClipComposite | null>;
  segments: Parameters<VideoExportService["exportVideoClips"]>[0]["clips"];
  /**
   * The total duration this Video's Clips ask for, in seconds — what an honest
   * encode would produce, including the final-clip padding.
   */
  requestedDurationInSeconds: number;
};

const draftVideoIdOf = async (videoId: string) => {
  const [row] = await testDb
    .select({ lineageId: videosTable.lineageId })
    .from(videosTable)
    .where(eq(videosTable.id, videoId));
  if (!row) return videoId;
  const [twin] = await testDb
    .select({ id: videosTable.id })
    .from(videosTable)
    .innerJoin(lessonsTable, eq(lessonsTable.id, videosTable.lessonId))
    .innerJoin(sectionsTable, eq(sectionsTable.id, lessonsTable.sectionId))
    .innerJoin(commitsTable, eq(commitsTable.id, sectionsTable.commitId))
    .where(
      and(
        eq(videosTable.lineageId, row.lineageId),
        eq(commitsTable.commitState, "draft")
      )
    );
  return twin?.id ?? videoId;
};

const withDraftVideoIds = (
  layer: Layer.Layer<VideoExportService>,
  exportedAs: Map<string, string>
): Layer.Layer<VideoExportService> =>
  Layer.effect(
    VideoExportService,
    Effect.map(VideoExportService, (inner) =>
      VideoExportService.make({
        ...inner,
        exportVideoClips: (exportOpts) =>
          Effect.tryPromise(() => draftVideoIdOf(exportOpts.videoId)).pipe(
            Effect.orDie,
            Effect.tap((draftVideoId) => {
              exportedAs.set(draftVideoId, exportOpts.videoId);
            }),
            Effect.flatMap((draftVideoId) =>
              inner.exportVideoClips({ ...exportOpts, videoId: draftVideoId })
            ),
            Effect.map((exported) => {
              const folder = path.dirname(exported.outputPath);
              const written = assertUnder(folder, exported.outputPath);
              const outputPath = assertUnder(
                folder,
                `${exportOpts.videoId}.mp4`
              );
              if (fs.existsSync(written)) {
                fs.renameSync(written, outputPath);
              }
              return { ...exported, outputPath };
            })
          ),
      })
    )
  ).pipe(Layer.provide(layer));

/** Register the shared database and fake-Dropbox lifecycle hooks. */
export function setupPublishServiceTests() {
  beforeAll(async () => {
    const result = await createTestDb();
    testDb = result.testDb;
  });

  afterEach(() => {
    fakeDropbox?.cleanup();
  });
}

/**
 * A one-Section Course with `videoCount` Lessons, each holding one complete and
 * shippable but not-yet-exported Video — so a Publish has to render every one
 * of them. Clip timings differ per Video, so each has its own Export Hash and
 * therefore its own file in the bundle.
 */
/** One run of the fake compositing pass, as the test that steers it sees it. */
export type FakeCompositeRun = {
  videoId: string;
  videoPath: string;
  overlays: ReadonlyArray<{
    inputPath: string;
    startInSeconds: number;
    endInSeconds: number;
  }>;
};

/**
 * What the fake compositing pass appends to an export it composites onto, so a
 * test can tell a composited export from an untouched one by its bytes alone.
 */
export const COMPOSITED_BYTES_MARKER = "+overlays";

export const setupPublishableCourse = async (opts?: {
  mockVideoProcessing?: Layer.Layer<VideoExportService>;
  videoCount?: number;
  config?: Record<string, string>;
  /**
   * Environment variables to REMOVE from the config provider, so a test can
   * exercise what a box with an incomplete `.env` does. Applied after
   * `config`.
   */
  unsetConfig?: string[];
  /**
   * The bytes the fake renderer writes. Called once per export, so a Video can
   * be re-exported into DIFFERENT bytes without any of its Clips changing —
   * which is the whole of a re-export.
   *
   * Default: the same fixed string on every run of every Video.
   */
  renderBytes?: (run: FakeRenderRun) => string;
  /**
   * The duration the fake renderer reports for the file it just wrote, in
   * seconds. Returning less than `requestedDurationInSeconds` is a truncated
   * export — the file ffmpeg left behind is shorter than its Clips ask for.
   *
   * Default: exactly what the Clips asked for, i.e. an honest encode.
   */
  renderDurationInSeconds?: (run: FakeRenderRun) => number;
  /**
   * What the fake probe reports for an export ALREADY on disk, in seconds —
   * the file the export step finds at its address and would otherwise skip.
   * Returning less than the Video's Clips ask for is an export that was
   * truncated before anything checked.
   *
   * Default: a duration no test's Clips can exceed, i.e. a sound file.
   */
  measureExportDurationInSeconds?: (probe: { exportPath: string }) => number;
  /**
   * Fail every Definition Card render with this error — a Chromium that will
   * not start, a cache directory that cannot be written. The export then never
   * reaches its compositing pass.
   *
   * Default: every card renders.
   */
  failCardRenderWith?: unknown;
  /**
   * Throw this from every write to a Video's log — a full disk under
   * `.data/logs`. Default: every write lands.
   */
  throwOnLogWrite?: Error;
  /**
   * Film every Video with the CVM recorder: its Clips are cut from one
   * Recording Session (Code, then Camera from 5 s). Default: OBS Clips.
   */
  cvmRecorder?: boolean;
}) => {
  const videoCount = opts?.videoCount ?? 1;
  await truncateAllTables(testDb);

  fakeDropbox = createFakeDropbox();
  fakeDropbox.install();

  // `finished-videos/` on a temp Storage Root, with the Exported Video
  // rename recorded so export GC runs as it does after the switch (#2104).
  finishedVideosDir = path.join(
    fs.mkdtempSync(path.join(tmpdir(), "publish-test-videos-")),
    "finished-videos"
  );
  fs.mkdirSync(finishedVideosDir);
  fs.writeFileSync(
    path.join(finishedVideosDir, EXPORT_HASH_RENAME_MARKER),
    "{}"
  );

  // Seed Dropbox auth.
  await testDb.insert(dropboxAuth).values({
    accessToken: FAKE_ACCESS_TOKEN,
    refreshToken: "fake-refresh-token",
    expiresAt: toDate(nowMs() + 3600 * 1000),
  });

  const drizzleLayer = Layer.succeed(DrizzleService, testDb as any);
  const dbLayer = Layer.mergeAll(
    ActingUser.test,
    CourseOperationsService.Default,
    VideoOperationsService.Default,
    CommitOperationsService.Default,
    LessonSectionOperationsService.Default,
    LinkAuthOperationsService.Default
  ).pipe(Layer.provide(drizzleLayer));

  const course = await Effect.gen(function* () {
    const courseOps = yield* CourseOperationsService;
    return yield* courseOps.createCourse({ name: "test-course" });
  }).pipe(Effect.provide(dbLayer), Effect.runPromise);

  const version = await Effect.gen(function* () {
    const versionOps = yield* CommitOperationsService;
    return yield* versionOps.createDraft({
      repoId: course.id,
      name: "v1",
    });
  }).pipe(Effect.provide(dbLayer), Effect.runPromise);

  const section = await Effect.gen(function* () {
    const lsOps = yield* LessonSectionOperationsService;
    const sections = yield* lsOps.createSections({
      commitId: version.id,
      sections: [{ sectionPathWithNumber: "01-intro", sectionNumber: 1 }],
    });
    return sections[0]!;
  }).pipe(Effect.provide(dbLayer), Effect.runPromise);

  // Video n's clips are shifted by n, so every Video gets a distinct Export
  // Hash — and therefore a distinct export file and bundle entry. Video 0's
  // timings are the historical ones, so its Export Hash is stable.
  const recordingSession = opts?.cvmRecorder
    ? await (async () => {
        const [row] = await testDb
          .insert(recordingSessionsTable)
          .values({
            cameraFilePath: "/rec/s1/camera.mkv",
            screenFilePath: "/rec/s1/screen.mkv",
            micFilePath: "/footage/recording.mp4",
            status: "stopped",
          })
          .returning();
        const sceneEvents = [{ fileTime: 5, scene: "Camera" as const }];
        await testDb
          .insert(recordingSessionSceneEventsTable)
          .values(
            sceneEvents.map((e) => ({ ...e, recordingSessionId: row!.id }))
          );
        return { ...row!, sceneEvents };
      })()
    : null;
  const sessionColumns = {
    recordingSessionId: recordingSession?.id ?? null,
    sceneOverride: null,
    recordingSession,
  };

  const clipsForIndex = (index: number): ExportClip[] => [
    {
      videoFilename: "/footage/recording.mp4",
      sourceStartTime: 0,
      sourceEndTime: 10 + index,
      ...sessionColumns,
      pauseType: "none",
      zoomType: "none",
      overlays: [],
    },
    {
      videoFilename: "/footage/recording.mp4",
      sourceStartTime: 15,
      sourceEndTime: 25 + index,
      ...sessionColumns,
      pauseType: "none",
      zoomType: "none",
      overlays: [],
    },
  ];

  const videos: Array<{
    id: string;
    title: string;
    lessonPath: string;
    exportHash: string;
    /** Where this Video lands inside the bundle directory. */
    relativeAssetPath: string;
  }> = [];

  let firstLesson: { id: string } | undefined;
  for (let index = 0; index < videoCount; index++) {
    const lessonPath = `01.${String(index + 1).padStart(2, "0")}-welcome`;
    // Every lesson's fixture path parses to the same title ("welcome") once
    // stripped, so the derived path (title-only, no number — see
    // mattpocock/personal-wiki#1006) disambiguates same-titled
    // siblings by rank order: bare "welcome" for the first, "welcome-2" for
    // the second, and so on.
    const derivedLessonPath = index === 0 ? "welcome" : `welcome-${index + 1}`;
    const lesson = await Effect.gen(function* () {
      const lsOps = yield* LessonSectionOperationsService;
      const lessons = yield* lsOps.createLessons(section.id, [
        { lessonPathWithNumber: lessonPath, lessonNumber: index + 1 },
      ]);
      return lessons[0]!;
    }).pipe(Effect.provide(dbLayer), Effect.runPromise);
    firstLesson ??= lesson;

    const video = await Effect.gen(function* () {
      const videoOps = yield* VideoOperationsService;
      return yield* videoOps.createVideo(lesson.id, {
        title: "Problem",
        originalFootagePath: "/tmp/footage.mp4",
      });
    }).pipe(Effect.provide(dbLayer), Effect.runPromise);

    const videoClips = clipsForIndex(index);
    await testDb.insert(clipsTable).values(
      videoClips.map(({ recordingSession: _, ...clip }, clipIndex) => ({
        ...clip,
        videoId: video.id,
        order: `a${clipIndex}`,
        text: clipIndex === 0 ? "Hello world" : "Welcome to the course",
        pauseType: "none" as const,
      }))
    );

    await testDb.insert(chaptersTable).values({
      videoId: video.id,
      name: "Introduction",
      order: "a",
    });
    await testDb
      .update(videosTable)
      .set({ body: "Lesson body content", description: "SEO description" })
      .where(eq(videosTable.id, video.id));

    videos.push({
      id: video.id,
      title: video.title,
      lessonPath,
      exportHash: computeExportHash(videoClips, "landscape", [])!,
      relativeAssetPath: `intro/${derivedLessonPath}/${video.title}.mp4`,
    });
  }

  const video = videos[0]!;
  const exportHash = video.exportHash;

  // How many times each Video has been rendered, so a fake renderer can answer
  // differently on a later run.
  const runNumbers = new Map<string, number>();

  // Every run of the fake compositing pass, in order — the seam that proves a
  // Video with no Overlays never asks ffmpeg for a second encode.
  const compositeRuns: FakeCompositeRun[] = [];

  const overlayRenderCache = createFakeOverlayRenderCache({
    failWith: opts?.failCardRenderWith,
  });

  const defaultMockVideoProcessing = Layer.succeed(VideoExportService, {
    exportVideoClips: (
      exportOpts: Parameters<VideoExportService["exportVideoClips"]>[0]
    ) =>
      Effect.sync(() => {
        const videoId: string = exportOpts.videoId;
        const runNumber = (runNumbers.get(videoId) ?? 0) + 1;
        runNumbers.set(videoId, runNumber);

        const run: FakeRenderRun = {
          videoId,
          exportedVideoId: exportedAs.get(videoId) ?? videoId,
          runNumber,
          composites: exportOpts.clips.flatMap((segment) =>
            segment.kind === "clipMockup" ? [] : [segment.composite]
          ),
          segments: exportOpts.clips,
          requestedDurationInSeconds: exportOpts.clips.reduce(
            (total, segment) => total + segment.duration,
            0
          ),
        };

        const outputPath = path.join(finishedVideosDir, `${videoId}.mp4`);
        fs.mkdirSync(path.dirname(outputPath), { recursive: true });
        fs.writeFileSync(
          outputPath,
          opts?.renderBytes?.(run) ?? DEFAULT_RENDERED_BYTES
        );
        exportOpts.onStageChange?.("concatenating-clips");
        exportOpts.onProgress?.({
          stage: "concatenating-clips",
          percent: 50,
        });
        exportOpts.onProgress?.({
          stage: "concatenating-clips",
          percent: 99,
        });
        exportOpts.onStageChange?.("normalizing-audio");
        exportOpts.onProgress?.({ stage: "normalizing-audio", percent: 50 });
        return {
          outputPath,
          durationInSeconds:
            opts?.renderDurationInSeconds?.(run) ??
            run.requestedDurationInSeconds,
        };
      }),
    compositeOverlaysOntoExport: (compositeOpts: FakeCompositeRun) =>
      Effect.sync(() => {
        compositeRuns.push(compositeOpts);
        fs.appendFileSync(compositeOpts.videoPath, COMPOSITED_BYTES_MARKER);
        return compositeOpts.videoPath;
      }),
    getVideoDurationInSeconds: (exportPath: string) =>
      Effect.sync(
        () =>
          opts?.measureExportDurationInSeconds?.({ exportPath }) ??
          SOUND_FAKE_EXPORT_DURATION_IN_SECONDS
      ),
  } as any);
  const exportedAs = new Map<string, string>();
  const mockVideoProcessing = withDraftVideoIds(
    opts?.mockVideoProcessing ?? defaultMockVideoProcessing,
    exportedAs
  );

  const configMap = new Map([
    ["STORAGE_ROOTS", path.dirname(finishedVideosDir)],
    ["DROPBOX_REMOTE_PATH", DROPBOX_REMOTE_PATH],
    ["DROPBOX_APP_KEY", "test-dropbox-app-key"],
    ["DROPBOX_APP_SECRET", "test-dropbox-app-secret"],
    ...Object.entries(opts?.config ?? {}),
  ]);
  for (const key of opts?.unsetConfig ?? []) configMap.delete(key);
  const configLayer = Layer.setConfigProvider(
    ConfigProvider.fromMap(configMap)
  );

  // The export writes why a stage failed into the Video's own log. In memory
  // here, so the suite leaves no `.data/logs` behind and a test can read back
  // what a failure said.
  const videoEditorLogger = createFakeVideoEditorLogger({
    throwOnWrite: opts?.throwOnLogWrite,
  });

  const coreTestLayer = Layer.mergeAll(
    ActingUser.test,
    CourseOperationsService.Default,
    VideoOperationsService.Default,
    CommitOperationsService.Default,
    LinkAuthOperationsService.Default,
    ClipMockupOperationsService.Default,
    mockVideoProcessing,
    overlayRenderCache.layer,
    videoEditorLogger.layer,
    NodeContext.layer
  ).pipe(Layer.provide(drizzleLayer), Layer.provide(configLayer));

  const testLayer = Layer.mergeAll(
    ActingUser.test,
    fastCopyBatchPolls,
    coreTestLayer,
    // A Batch export runs only in the Sidecar; the suite stands in for it.
    SidecarContextTest,
    CoursePublishService.Default.pipe(Layer.provide(coreTestLayer))
  );

  const run = <A, E>(effect: Effect.Effect<A, E, any>) =>
    Effect.runPromise(
      effect.pipe(Effect.provide(testLayer) as any)
    ) as Promise<A>;

  /**
   * Open a hard gap on a seeded Video by taking its `body` away. Its Lesson
   * then ships as a Placeholder Lesson (at a floor that reaches it) or is
   * withheld — either way the Lesson contributes no .mp4, so unfilming every
   * seeded Video leaves a syllabus-only release.
   */
  const unfilm = async (videoId: string) => {
    await testDb
      .update(videosTable)
      .set({ body: null })
      .where(eq(videosTable.id, videoId));
  };

  return {
    course,
    version,
    section,
    exportedVideoIdOf: (draftVideoId: string) => exportedAs.get(draftVideoId),
    /** The Lesson the first seeded Video sits on. */
    lesson: firstLesson!,
    /** The database-only layers, for seeding more rows in a test. */
    dbLayer,
    video,
    videos,
    exportHash,
    run,
    unfilm,
    /** Every Definition Card the export step asked to be rendered. */
    cardRenderRequests: overlayRenderCache.requests,
    /** Every run of the compositing pass. Empty means it never ran. */
    compositeRuns,
    /** Every line the export wrote to the Video's log. */
    videoLog: videoEditorLogger,
  };
};
