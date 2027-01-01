import { Effect, Schema } from "effect";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { makeAction } from "@/services/route-action.server";
import { ExpectedRevFieldSchema } from "@/services/expected-rev-schema";

const setFreeSchema = Schema.Struct({
  free: Schema.Literal("true", "false"),
  expectedRev: ExpectedRevFieldSchema,
});

export const action = makeAction({
  input: "formData",
  errors: {
    NotFoundError: 404,
    NotDraftError: 409,
    StaleWriteError: 409,
  },
  effect: ({ params, payload }) =>
    Effect.gen(function* () {
      const { free, expectedRev } =
        yield* Schema.decodeUnknown(setFreeSchema)(payload);
      const videoOps = yield* VideoOperationsService;
      const saved = yield* videoOps.updateVideoFree({
        videoId: params.videoId ?? "",
        free: free === "true",
        expectedRev,
      });
      return { ok: true, rev: saved.rev };
    }),
});
