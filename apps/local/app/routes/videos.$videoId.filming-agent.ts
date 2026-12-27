import { makeAction } from "@/services/route-action.server";
import {
  filmingAgentEntrySchema,
  filmingAgentPrompt,
  filmingAgentReplyStream,
  unreadRepoFiles,
  withRepoFiles,
} from "@/prompts/filming-agent";
import { writerLanguageModel } from "@/services/fake-writer-model";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { readVideoFilesForPrompt } from "@/services/text-writing-agent";
import { isImageFilePath } from "@/lib/image-file-path";
import { createTextStreamResponse, streamText } from "ai";
import { Config, Effect, Schema } from "effect";

const filmingAgentModel = Config.string("CVM_FILMING_AGENT_MODEL").pipe(
  Config.withDefault("claude-sonnet-5-5")
);

const requestSchema = Schema.Struct({
  entries: Schema.Array(filmingAgentEntrySchema),
});

export const action = makeAction({
  input: "json",
  effect: ({ params, payload, request }) =>
    Effect.gen(function* () {
      const { entries } = yield* Schema.decodeUnknown(requestSchema)(payload);
      const modelId = yield* filmingAgentModel;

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
        ...filmingAgentPrompt(withRepoFiles(entries, resolved)),
        abortSignal: request.signal,
      });
      return createTextStreamResponse({
        textStream: filmingAgentReplyStream(result, { modelId, resolved }),
      });
    }),
});
