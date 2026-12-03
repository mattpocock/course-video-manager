import { Effect, Schema } from "effect";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { makeAction } from "@/services/route-action.server";
import { ExpectedRevFieldSchema } from "@/services/expected-rev-schema";

const renameVideoSchema = Schema.Struct({
  name: Schema.String.pipe(
    Schema.minLength(1, { message: () => "Video name cannot be empty" })
  ),
  expectedRev: ExpectedRevFieldSchema,
});

export const action = makeAction({
  input: "formData",
  errors: {
    VideoTitleTakenError: 409,
    VersionNotDraftError: 409,
    StaleWriteError: 409,
  },
  effect: ({ params, payload }) =>
    Effect.gen(function* () {
      const { name, expectedRev } =
        yield* Schema.decodeUnknown(renameVideoSchema)(payload);

      const videoOps = yield* VideoOperationsService;

      const { rev } = yield* videoOps.updateVideoTitle({
        videoId: params.videoId!,
        title: name.trim(),
        expectedRev,
      });

      return { success: true, rev };
    }),
});
