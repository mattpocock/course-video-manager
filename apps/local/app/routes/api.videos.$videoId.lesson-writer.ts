import { loadWriterContext } from "@/services/video-posting-context.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { makeLoader, makeAction } from "@/services/route-action.server";
import { Effect, Schema } from "effect";
import { ExpectedRevFieldSchema } from "@/services/expected-rev-schema";

/**
 * On-demand data for opening the lesson writer / SEO modals from anywhere
 * (course view, video editor) without being on the Lesson tab. Returns the
 * current body/description plus the resolved writer context.
 */
export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.gen(function* () {
      const videoId = params.videoId!;
      const videoOps = yield* VideoOperationsService;
      const video = yield* videoOps.getVideoWithLessonById(videoId);
      const writerContext = yield* loadWriterContext(videoId);
      return {
        body: video.body,
        description: video.description,
        rev: video.rev,
        writerContext,
      };
    }),
});

const saveSchema = Schema.Union(
  Schema.Struct({
    intent: Schema.Literal("updateBody"),
    body: Schema.String,
    expectedRev: ExpectedRevFieldSchema,
  }),
  Schema.Struct({
    intent: Schema.Literal("updateDescription"),
    description: Schema.String,
    expectedRev: ExpectedRevFieldSchema,
  })
);

export const action = makeAction({
  input: "formData",
  errors: {
    NotFoundError: 404,
    VersionNotDraftError: 409,
    StaleWriteError: 409,
  },
  effect: ({ params, payload }) =>
    Effect.gen(function* () {
      const videoId = params.videoId!;
      const videoOps = yield* VideoOperationsService;
      const save = yield* Schema.decodeUnknown(saveSchema)(payload);
      const saved =
        save.intent === "updateBody"
          ? yield* videoOps.updateVideoBody({
              videoId,
              body: save.body || null,
              expectedRev: save.expectedRev,
            })
          : yield* videoOps.updateVideoDescription({
              videoId,
              description: save.description || null,
              expectedRev: save.expectedRev,
            });
      return { ok: true, rev: saved.rev };
    }),
});
