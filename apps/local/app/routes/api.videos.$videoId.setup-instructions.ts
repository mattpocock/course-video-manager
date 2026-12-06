import { VideoOperationsService } from "@/services/db-video-operations.server";
import { makeLoader, makeAction } from "@/services/route-action.server";
import { Effect, Schema } from "effect";
import { ExpectedRevFieldSchema } from "@/services/expected-rev-schema";

export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.gen(function* () {
      const videoOps = yield* VideoOperationsService;
      const video = yield* videoOps.getVideoRowById(params.videoId ?? "");
      return {
        setupInstructions: video.setupInstructions,
        oldScript: video.script,
        rev: video.rev,
      };
    }),
});

const saveSchema = Schema.Struct({
  intent: Schema.Literal("updateSetupInstructions"),
  setupInstructions: Schema.String,
  expectedRev: ExpectedRevFieldSchema,
});

export const action = makeAction({
  input: "formData",
  errors: {
    NotFoundError: 404,
    VersionNotDraftError: 409,
    StaleWriteError: 409,
  },
  effect: ({ params, payload }) =>
    Effect.gen(function* () {
      const videoOps = yield* VideoOperationsService;
      const save = yield* Schema.decodeUnknown(saveSchema)(payload);
      const saved = yield* videoOps.updateVideoSetupInstructions({
        videoId: params.videoId ?? "",
        setupInstructions: save.setupInstructions || null,
        expectedRev: save.expectedRev,
      });
      return { ok: true, rev: saved.rev };
    }),
});
