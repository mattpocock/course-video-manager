import { makeAction } from "@/services/route-action.server";
import { producerPrompt, producerReplyStream } from "@/prompts/producer";
import { writerLanguageModel } from "@/services/fake-writer-model";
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
    kind: Schema.Literal("insertion-point-moved"),
    recentClips: Schema.Array(Schema.String),
    targetClipMockup: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("clip-deleted"),
    transcript: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("author-message"),
    text: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literal("reply"), text: Schema.String })
);

const requestSchema = Schema.Struct({
  entries: Schema.Array(entrySchema),
});

export const action = makeAction({
  input: "json",
  effect: ({ payload, request }) =>
    Effect.gen(function* () {
      const { entries } = yield* Schema.decodeUnknown(requestSchema)(payload);
      const modelId = yield* producerModel;
      const result = streamText({
        model: writerLanguageModel(modelId),
        ...producerPrompt(entries),
        abortSignal: request.signal,
      });
      return createTextStreamResponse({
        textStream: producerReplyStream(result),
      });
    }),
});
