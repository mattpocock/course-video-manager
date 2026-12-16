import { Effect, Schema } from "effect";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { makeAction } from "@/services/route-action.server";
import { EditLogService } from "@cvm/core/services/edit-log.server";
import { videoFileExists } from "@/services/video-files";
import { deleteVideoFileByName } from "@/services/video-file-delete.server";
import { data } from "react-router";

const deleteFileSchema = Schema.Struct({
  videoId: Schema.String,
  path: Schema.String.pipe(Schema.minLength(1)),
});

export const action = makeAction({
  input: "formData",
  errors: {
    NotFoundError: 404,
    InvalidVideoFilePathError: 400,
    VideoFileInCommitError: 422,
  },
  effect: ({ payload }) =>
    Effect.gen(function* () {
      const parsed = yield* Schema.decodeUnknown(deleteFileSchema)(payload);

      const videoOps = yield* VideoOperationsService;

      const video = yield* videoOps.getVideoDeepById(parsed.videoId);

      const fileExists = yield* videoFileExists(video.lineageId, parsed.path);
      if (!fileExists) {
        return yield* Effect.die(data("File not found", { status: 404 }));
      }

      yield* deleteVideoFileByName(video.lineageId, parsed.path);
      yield* (yield* EditLogService).recordVideoFileEdit(video.id, "delete");

      return { success: true, path: parsed.path };
    }),
});
