import { Option, Schema } from "effect";
import {
  readStored,
  removeStored,
  writeStored,
} from "@/hooks/use-local-storage";
import { producerEntrySchema, producerUsageSchema } from "@/prompts/producer";
import type { producerReducer } from "./producer-reducer";

export const PRODUCER_CONVERSATION_STORAGE_KEY =
  "video-editor:producer-conversation";

const savedConversationSchema = Schema.Struct({
  videoId: Schema.String,
  heard: Schema.Struct({
    transcribed: Schema.mutable(
      Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String }))
    ),
    clips: Schema.mutable(Schema.Array(Schema.String)),
    targetClipMockup: Schema.NullOr(Schema.String),
  }),
  entries: Schema.mutable(Schema.Array(producerEntrySchema)),
  usage: Schema.optional(
    Schema.extend(
      producerUsageSchema,
      Schema.Struct({ sentEntries: Schema.Number })
    )
  ),
});

const decodeSaved = Schema.decodeUnknownOption(
  Schema.parseJson(savedConversationSchema)
);

export const parseSavedProducerConversation = (
  raw: string | null
): producerReducer.SavedConversation | null =>
  raw === null ? null : Option.getOrNull(decodeSaved(raw));

export const loadProducerConversation =
  (): producerReducer.SavedConversation | null =>
    parseSavedProducerConversation(
      readStored(PRODUCER_CONVERSATION_STORAGE_KEY)
    );

export const saveProducerConversation = (
  conversation: producerReducer.SavedConversation
): void =>
  writeStored(PRODUCER_CONVERSATION_STORAGE_KEY, JSON.stringify(conversation));

export const forgetProducerConversation = (): void =>
  removeStored(PRODUCER_CONVERSATION_STORAGE_KEY);
