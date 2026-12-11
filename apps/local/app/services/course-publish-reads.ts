import { Effect } from "effect";
import { FileSystem } from "@effect/platform";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";
import type { ClipSourceColumns } from "@/packages/clip-source";
import {
  computeExportHash,
  computeVideoExportHash,
  exportClipMockupsOf,
  exportFilename,
  type ExportOverlay,
  toExportClips,
} from "./export-hash";
import { existsOnStorage } from "@/packages/storage/server";
import { locateExportedVideo } from "./finished-videos.server";
import { storageRootsConfig } from "./storage-roots";
import {
  ANNOUNCE_NOTHING,
  type PlaceholderFloor,
} from "@/packages/course-json";
import {
  validatePublishability as validatePublishabilityCore,
  validateVersionPublishability as validateVersionPublishabilityCore,
  type VersionTree,
} from "./course-publish-readiness";

export type VideoForExport = {
  id: string;
  format: string;
  lesson?: {
    section: { commit: { repo: { id: string } } };
  } | null;
  clips: Array<
    ClipSourceColumns & {
      pauseType: string;
      zoomType: string;
      order: string;
      overlays: ExportOverlay[];
    }
  >;
};

/**
 * The read side of Publish: where a Video's export lives, whether it is on
 * disk, and the publish gate. Nothing here spawns a process, so the app
 * server has it (`CoursePublishReadService`, in `layerLive`), and so does the
 * Sidecar's `CoursePublishService`, which adds the export and the Publish
 * themselves (docs/plans/background-jobs-sidecar.md, the spawn guard).
 */
export const makeCoursePublishReads = Effect.gen(function* () {
  const videoOps = yield* VideoOperationsService;
  const clipMockupOps = yield* ClipMockupOperationsService;
  const effectFs = yield* FileSystem.FileSystem;
  const storageRoots = yield* storageRootsConfig;

  const exportAddressOf = Effect.fn("exportAddressOf")(function* (
    videoOrId: string | VideoForExport
  ) {
    if (typeof videoOrId !== "string") {
      return {
        hash: computeExportHash(
          toExportClips(videoOrId.clips),
          videoOrId.format,
          storageRoots
        ),
        namespace: videoOrId.lesson?.section.commit.repo.id ?? videoOrId.id,
      };
    }
    const video = yield* videoOps.getVideoWithClipsById(videoOrId);
    const clipMockups =
      yield* clipMockupOps.listClipMockupsByVideoId(videoOrId);
    return {
      hash: computeVideoExportHash({
        clips: toExportClips(video.clips),
        format: video.format,
        storageRoots,
        clipMockups: exportClipMockupsOf(
          video.lineageId,
          video.clips,
          clipMockups
        ),
      }),
      namespace: video.lesson?.section.commit.repo.id ?? video.id,
    };
  });

  /**
   * Where a Video's Exported Video is: on whichever Storage Root has it, or —
   * when none does — where an export would write it (the first root).
   */
  const resolveExportPath = Effect.fn("resolveExportPath")(function* (
    videoOrId: string | VideoForExport
  ) {
    const { hash, namespace } = yield* exportAddressOf(videoOrId);
    if (!hash) return null;
    return yield* locateExportedVideo(
      storageRoots,
      exportFilename(namespace, hash)
    );
  });

  const isExported = Effect.fn("isExported")(function* (
    videoOrId: string | VideoForExport
  ) {
    const exportPath = yield* resolveExportPath(videoOrId);
    if (!exportPath) return false;
    // An Exported Video on an Offline Storage Root is not there for now.
    return yield* existsOnStorage(exportPath, storageRoots).pipe(
      Effect.provideService(FileSystem.FileSystem, effectFs)
    );
  });

  // The publish validation gate. The computation itself lives in
  // ./course-publish-readiness so it can also be read on its own — by the
  // `cvm course readiness` CLI verb — without dragging in the export stack.
  // Its deps are closed over here so callers of this service method don't
  // inherit them.
  const readinessContext = yield* Effect.context<
    | CommitOperationsService
    | ClipMockupOperationsService
    | FileSystem.FileSystem
  >();
  const validatePublishability = Effect.fn("validatePublishability")(function* (
    versionId: string,
    placeholderFloor: PlaceholderFloor = ANNOUNCE_NOTHING
  ) {
    return yield* validatePublishabilityCore(versionId, placeholderFloor).pipe(
      Effect.provide(readinessContext)
    );
  });

  // Same gate over a tree the caller already read (the publish page loader).
  const validatePublishabilityOfTree = Effect.fn(
    "validatePublishabilityOfTree"
  )(function* (
    version: VersionTree,
    placeholderFloor: PlaceholderFloor = ANNOUNCE_NOTHING
  ) {
    return yield* validateVersionPublishabilityCore(
      version,
      placeholderFloor
    ).pipe(Effect.provide(readinessContext));
  });

  return {
    resolveExportPath,
    isExported,
    validatePublishability,
    validatePublishabilityOfTree,
  };
});

/** The read side of Publish, for routes: no export, no Publish, no spawn. */
export class CoursePublishReadService extends Effect.Service<CoursePublishReadService>()(
  "CoursePublishReadService",
  { effect: makeCoursePublishReads }
) {}
