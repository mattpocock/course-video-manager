import { Effect, Schema } from "effect";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { makeAction } from "@/services/route-action.server";
import { ExpectedRevSchema } from "@/services/expected-rev-schema";

const youtubeDraftSchema = Schema.Struct({
  title: Schema.String,
  description: Schema.String,
  expectedRev: ExpectedRevSchema,
});

/** The YouTube page saves its YouTube Draft here as it is typed. */
export const action = makeAction({
  input: "json",
  errors: {
    NotFoundError: 404,
    VersionNotDraftError: 409,
    StaleWriteError: 409,
  },
  effect: ({ params, payload }) =>
    Effect.gen(function* () {
      const draft = yield* Schema.decodeUnknown(youtubeDraftSchema)(payload);
      const videoOps = yield* VideoOperationsService;
      const saved = yield* videoOps.updateYoutubeDraft({
        videoId: params.videoId!,
        ...draft,
      });
      return { ok: true, rev: saved.rev };
    }),
});
