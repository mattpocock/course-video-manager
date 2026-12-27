import { makeAction } from "@/services/route-action.server";
import {
  producerPrompt,
  producerReplyStream,
  unreadRepoFiles,
  withRepoFiles,
} from "@/prompts/producer";
import { writerLanguageModel } from "@/services/fake-writer-model";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { readVideoFilesForPrompt } from "@/services/text-writing-agent";
import { isImageFilePath } from "@/lib/image-file-path";
import { createTextStreamResponse, streamText } from "ai";
import { Config, Effect, Schema } from "effect";

const producerModel = Config.string("CVM_PRODUCER_MODEL").pipe(
  Config.withDefault("claude-sonnet-5-5")
);

const entrySchema = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal("brief"),
    animatic: Schema.String,
    targetClipMockup: Schema.NullOr(Schema.String),
    clips: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("clip-transcribed"),
    transcript: Schema.String,
    recentClips: Schema.Array(Schema.String),
    targetClipMockup: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("author-message"),
    text: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("context"),
    source: Schema.Literal("animatic", "diagram", "previous-video"),
    text: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("repo-files"),
    paths: Schema.Array(Schema.String),
    files: Schema.NullOr(
      Schema.Array(
        Schema.Struct({ path: Schema.String, content: Schema.String })
      )
    ),
  }),
  Schema.Struct({ kind: Schema.Literal("reply"), text: Schema.String })
);

const requestSchema = Schema.Struct({
  entries: Schema.Array(entrySchema),
});

export const action = makeAction({
  input: "json",
  effect: ({ params, payload, request }) =>
    Effect.gen(function* () {
      const { entries } = yield* Schema.decodeUnknown(requestSchema)(payload);
      const modelId = yield* producerModel;

      const unread = unreadRepoFiles(entries);
      const resolved =
        unread.length === 0
          ? []
          : yield* Effect.gen(function* () {
              const videoOps = yield* VideoOperationsService;
              const video = yield* videoOps.getVideoWithLessonById(
                params.videoId ?? ""
              );
              return yield* Effect.forEach(unread, ({ index, paths }) =>
                readVideoFilesForPrompt({
                  lineageId: video.lineageId,
                  enabledFiles: paths.filter((path) => !isImageFilePath(path)),
                }).pipe(
                  Effect.map((read) => ({
                    index,
                    paths,
                    files: read.textFiles,
                  }))
                )
              );
            });

      const result = streamText({
        model: writerLanguageModel(modelId),
        ...producerPrompt(withRepoFiles(entries, resolved)),
        abortSignal: request.signal,
      });
      return createTextStreamResponse({
        textStream: producerReplyStream(result, resolved),
      });
    }),
});
