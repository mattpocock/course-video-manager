import { loadWriterContext } from "@/services/video-posting-context.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { makeLoader, makeAction } from "@/services/route-action.server";
import { Effect, Schema } from "effect";
import { ExpectedRevFieldSchema } from "@/services/expected-rev-schema";

/**
 * On-demand data for editing a video's Script from anywhere (course-view context
 * menu, video-editor Script tab) — the current script plus the resolved writer
 * context the WritableField needs. Mirrors the lesson-writer route.
 */
export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.gen(function* () {
      const videoId = params.videoId!;
      const videoOps = yield* VideoOperationsService;
      const video = yield* videoOps.getVideoWithLessonById(videoId);
      const writerContext = yield* loadWriterContext(videoId);
      return {
        script: video.script,
        rev: video.rev,
        writerContext,
      };
    }),
});

const saveSchema = Schema.Struct({
  intent: Schema.Literal("updateScript"),
  script: Schema.String,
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
      const saved = yield* videoOps.updateVideoScript({
        videoId: params.videoId!,
        script: save.script || null,
        expectedRev: save.expectedRev,
      });
      return { ok: true, rev: saved.rev };
    }),
});
