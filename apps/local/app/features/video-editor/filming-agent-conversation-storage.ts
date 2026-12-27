import { Option, Schema } from "effect";
import {
  readStored,
  removeStored,
  writeStored,
} from "@/hooks/use-local-storage";
import {
  filmingAgentEntrySchema,
  filmingAgentUsageSchema,
} from "@/prompts/filming-agent";
import type { filmingAgentReducer } from "./filming-agent-reducer";

export const FILMING_AGENT_CONVERSATION_STORAGE_KEY =
  "video-editor:filming-agent-conversation";

const savedConversationSchema = Schema.Struct({
  videoId: Schema.String,
  heard: Schema.Struct({
    transcribed: Schema.mutable(
      Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String }))
    ),
    clips: Schema.mutable(Schema.Array(Schema.String)),
    targetClipMockup: Schema.NullOr(Schema.String),
  }),
  entries: Schema.mutable(Schema.Array(filmingAgentEntrySchema)),
  usage: Schema.optional(
    Schema.extend(
      filmingAgentUsageSchema,
      Schema.Struct({ sentEntries: Schema.Number })
    )
  ),
});

const decodeSaved = Schema.decodeUnknownOption(
  Schema.parseJson(savedConversationSchema)
);

export const parseSavedFilmingAgentConversation = (
  raw: string | null
): filmingAgentReducer.SavedConversation | null =>
  raw === null ? null : Option.getOrNull(decodeSaved(raw));

const PRODUCER_ERA_STORAGE_KEY = "video-editor:producer-conversation";

const moveFromProducerEraKey = (): void => {
  const old = readStored(PRODUCER_ERA_STORAGE_KEY);
  if (old === null) return;
  if (readStored(FILMING_AGENT_CONVERSATION_STORAGE_KEY) === null)
    writeStored(FILMING_AGENT_CONVERSATION_STORAGE_KEY, old);
  removeStored(PRODUCER_ERA_STORAGE_KEY);
};

export const loadFilmingAgentConversation =
  (): filmingAgentReducer.SavedConversation | null => {
    moveFromProducerEraKey();
    return parseSavedFilmingAgentConversation(
      readStored(FILMING_AGENT_CONVERSATION_STORAGE_KEY)
    );
  };

export const saveFilmingAgentConversation = (
  conversation: filmingAgentReducer.SavedConversation
): void =>
  writeStored(
    FILMING_AGENT_CONVERSATION_STORAGE_KEY,
    JSON.stringify(conversation)
  );

export const forgetFilmingAgentConversation = (): void =>
  removeStored(FILMING_AGENT_CONVERSATION_STORAGE_KEY);
