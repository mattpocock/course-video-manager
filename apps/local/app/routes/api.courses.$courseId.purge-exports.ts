import { Effect, Schema } from "effect";
import { assertUnderFinishedVideos } from "@/services/finished-videos.server";
import { storageRootsConfig } from "@/services/storage-roots";
import { FileSystem } from "@effect/platform";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { makeAction } from "@/services/route-action.server";
import { CoursePublishReadService } from "@/services/course-publish-reads";

const purgeExportsSchema = Schema.Struct({
  versionId: Schema.String.pipe(Schema.minLength(1)),
});

export const action = makeAction({
  input: "formData",
  effect: ({ payload }) =>
    Effect.gen(function* () {
      const { versionId } =
        yield* Schema.decodeUnknown(purgeExportsSchema)(payload);

      const versionOps = yield* CommitOperationsService;
      const fs = yield* FileSystem.FileSystem;
      const publishService = yield* CoursePublishReadService;

      const videoIds = yield* versionOps.getVideoIdsForVersion(versionId);
      const storageRoots = yield* storageRootsConfig;

      let deletedCount = 0;
      for (const videoId of videoIds) {
        const exportPath = yield* publishService.resolveExportPath(videoId);
        if (!exportPath) continue;
        const videoPath = yield* assertUnderFinishedVideos(
          storageRoots,
          exportPath
        );
        const exists = yield* fs.exists(videoPath);
        if (exists) {
          yield* fs.remove(videoPath);
          deletedCount++;
        }
      }

      return { success: true, deletedCount, totalVideos: videoIds.length };
    }).pipe(
      Effect.catchAll((error) =>
        Effect.succeed({
          success: false,
          error: `Failed to purge exports: ${error}`,
        })
      )
    ),
});
