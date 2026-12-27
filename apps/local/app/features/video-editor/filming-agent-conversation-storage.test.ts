import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FILMING_AGENT_CONVERSATION_STORAGE_KEY,
  loadFilmingAgentConversation,
} from "./filming-agent-conversation-storage";

const OLD_KEY = "video-editor:producer-conversation";

const saved = {
  videoId: "v1",
  heard: { transcribed: [], clips: [], targetClipMockup: null },
  entries: [
    { kind: "reply", text: "<suggestion>And now a union.</suggestion>" },
  ],
};

const installStorage = (entries: Record<string, string>) => {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => entries[key] ?? null,
    setItem: (key: string, value: string) => {
      entries[key] = value;
    },
    removeItem: (key: string) => {
      delete entries[key];
    },
  });
  return entries;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loading the saved Filming Agent Conversation", () => {
  it("moves a conversation saved under the old key to the new key, once", () => {
    const entries = installStorage({ [OLD_KEY]: JSON.stringify(saved) });

    expect(loadFilmingAgentConversation()).toEqual(saved);
    expect(entries).toEqual({
      [FILMING_AGENT_CONVERSATION_STORAGE_KEY]: JSON.stringify(saved),
    });
    expect(loadFilmingAgentConversation()).toEqual(saved);
  });

  it("keeps the new key's conversation over the old key's, and drops the old key", () => {
    const newer = { ...saved, videoId: "v2" };
    const entries = installStorage({
      [OLD_KEY]: JSON.stringify(saved),
      [FILMING_AGENT_CONVERSATION_STORAGE_KEY]: JSON.stringify(newer),
    });

    expect(loadFilmingAgentConversation()).toEqual(newer);
    expect(entries).toEqual({
      [FILMING_AGENT_CONVERSATION_STORAGE_KEY]: JSON.stringify(newer),
    });
  });

  it("finds nothing when neither key holds a conversation", () => {
    installStorage({});
    expect(loadFilmingAgentConversation()).toBeNull();
  });
});
