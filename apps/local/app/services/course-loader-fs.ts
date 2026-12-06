import { FileSystem } from "@effect/platform";
import { Config, Effect, Option } from "effect";
import {
  computeExportHash,
  exportFilename,
  type ExportClip,
} from "./export-hash";
import { findExportedVideo } from "./finished-videos.server";
import { storageRootsConfig } from "./storage-roots";
import { authoringVideoWarnings, computeVideoWarnings } from "./video-warnings";

export const loadExportStatusMap = (opts: {
  courseId: string;
  videos: { id: string; format: string; clips: ExportClip[] }[];
}) =>
  Effect.gen(function* () {
    const configured = yield* Config.option(storageRootsConfig);

    const hasExportedVideoMap: Record<string, boolean> = {};
    if (Option.isNone(configured)) {
      for (const video of opts.videos) hasExportedVideoMap[video.id] = false;
      return hasExportedVideoMap;
    }
    const storageRoots = configured.value;

    yield* Effect.forEach(
      opts.videos,
      (video) =>
        Effect.gen(function* () {
          const hash = computeExportHash(
            video.clips,
            video.format,
            storageRoots
          );
          if (!hash) {
            hasExportedVideoMap[video.id] = false;
            return;
          }
          hasExportedVideoMap[video.id] = Option.isSome(
            yield* findExportedVideo(
              storageRoots,
              exportFilename(opts.courseId, hash)
            )
          );
        }),
      { concurrency: "unbounded" }
    );

    return hasExportedVideoMap;
  });

export const loadLessonFsMaps = (opts: {
  lessons: { id: string; fullPath: string }[];
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    const hasExplainerFolderMap: Record<string, boolean> = {};

    yield* Effect.forEach(
      opts.lessons,
      (lesson) =>
        Effect.gen(function* () {
          hasExplainerFolderMap[lesson.id] = yield* fs.exists(
            `${lesson.fullPath}/explainer`
          );
        }),
      { concurrency: "unbounded" }
    );

    return { hasExplainerFolderMap };
  });

export function toSlimVideo<
  T extends {
    clips: {
      id: string;
      sourceStartTime: number;
      sourceEndTime: number;
      order: string;
      archived: boolean;
    }[];
    chapters: { order: string; archived: boolean }[];
    lessonId?: string | null;
    body?: string | null;
    description?: string | null;
    script?: string | null;
    setupInstructions?: string | null;
  },
>(video: T) {
  // Drop the Old Script and the Setup Instructions: they can be long, and the
  // tree only needs to know an Old Script exists (for "Copy old script"). The
  // editor and the Setup Instructions tab load them separately.
  const {
    clips,
    chapters,
    script,
    setupInstructions: _setupInstructions,
    ...rest
  } = video;
  return {
    ...rest,
    hasScript: script != null && script !== "",
    clipCount: clips.length,
    totalDuration: clips.reduce(
      (acc, c) => acc + (c.sourceEndTime - c.sourceStartTime),
      0
    ),
    firstClipId: clips[0]?.id ?? null,
    // The authoring surfaces — the course view and the Section Workbench,
    // which reuse these components — show only the warnings Matt has to clear
    // himself. The Autofill owns the missing description and the missing
    // Chapters, so they are dropped HERE rather than in computeVideoWarnings:
    // Publish Readiness reads the unfiltered set and both still refuse a
    // release.
    warnings: authoringVideoWarnings(
      computeVideoWarnings({
        clips,
        chapters,
        lessonId: video.lessonId,
        body: video.body,
        description: video.description,
      })
    ),
  };
}
