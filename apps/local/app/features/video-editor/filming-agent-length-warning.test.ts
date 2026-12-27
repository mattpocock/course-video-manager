import { describe, expect, it, vi } from "vitest";
import { fromPartial } from "@total-typescript/shoehorn";
import type { EffectEntity } from "use-effect-reducer";
import { ReducerTester } from "@/test-utils/reducer-tester";
import {
  createInitialFilmingAgentState,
  getFilmingAgentLengthWarning,
  filmingAgentStateReducer,
  type filmingAgentReducer,
} from "./filming-agent-reducer";
import { parseSavedFilmingAgentConversation } from "./filming-agent-conversation-storage";

const context = (
  overrides: Partial<filmingAgentReducer.EditorContext> = {}
): filmingAgentReducer.EditorContext => ({
  animatic: 'Mockup 1: "Hello"',
  targetClipMockup: 'Mockup 1: "Hello"',
  clips: ["So that's a type."],
  transcribed: [{ id: "c1", text: "So that's a type." }],
  ...overrides,
});

const transcribedC2 = {
  type: "editor-context-changed" as const,
  context: context({
    clips: ["So that's a type.", "And this is a union."],
    transcribed: [
      { id: "c1", text: "So that's a type." },
      { id: "c2", text: "And this is a union." },
    ],
  }),
};

const runningStream = fromPartial<
  EffectEntity<filmingAgentReducer.State, filmingAgentReducer.Action>
>({ stop: () => {} });

const tester = (
  saved?: filmingAgentReducer.SavedConversation | null,
  video = { videoId: "v1", videoTitle: "Unions" }
) => {
  const t = new ReducerTester(
    filmingAgentStateReducer,
    createInitialFilmingAgentState({ ...video, saved })
  );
  vi.mocked(t.getExec()).mockReturnValue(runningStream);
  return t;
};

const SONNET_WINDOW = 200_000;

const settle = (
  t: ReturnType<typeof tester>,
  turnId: number,
  inputTokens: number
) =>
  t
    .send({
      type: "reply-chunk-received",
      turnId,
      text: `<suggestion>Turn ${turnId}.</suggestion>`,
    })
    .send({
      type: "reply-finished",
      turnId,
      usage: { inputTokens, contextWindow: SONNET_WINDOW },
    });

const answered = (inputTokens: number) =>
  settle(
    tester()
      .send({ type: "editor-context-changed", context: context() })
      .send({ type: "suggestions-opened" }),
    1,
    inputTokens
  );

const warning = (t: ReturnType<typeof tester>) =>
  getFilmingAgentLengthWarning(t.getState());

describe("the Filming Agent's length warning", () => {
  it("says nothing before the first reply", () => {
    const t = tester()
      .send({ type: "editor-context-changed", context: context() })
      .send({ type: "suggestions-opened" });

    expect(warning(t)).toBeNull();
  });

  it("says nothing while the last turn used less than 80% of the model's context window", () => {
    expect(warning(answered(159_000))).toBeNull();
  });

  it("warns once the last turn's input tokens reach 80% of the model's context window", () => {
    expect(warning(answered(160_000))).toEqual({ percent: 80 });
    expect(warning(answered(187_000))).toEqual({ percent: 94 });
  });

  it("goes by the latest settled turn", () => {
    const t = settle(answered(100_000).send(transcribedC2), 2, 170_000);

    expect(warning(t)).toEqual({ percent: 85 });
  });

  it("ignores a reply that a newer turn cancelled", () => {
    const t = answered(100_000)
      .send(transcribedC2)
      .send({ type: "message-sent", text: "Shorter, please." })
      .send({
        type: "reply-finished",
        turnId: 2,
        usage: { inputTokens: 190_000, contextWindow: SONNET_WINDOW },
      });

    expect(warning(t)).toBeNull();
  });

  it("counts context added since the last turn: a long Animatic change can bring the warning before the next reply", () => {
    const t = answered(150_000);
    expect(warning(t)).toBeNull();

    t.send({
      type: "editor-context-changed",
      context: context({ animatic: "x".repeat(48_000) }),
    });

    expect(t.getState().entries.at(-1)?.kind).toBe("context");
    expect(warning(t)).toEqual({ percent: 81 });
  });

  it("once the next turn settles, goes by the tokens it reports, counting nothing twice", () => {
    const t = answered(150_000).send({
      type: "editor-context-changed",
      context: context({ animatic: "x".repeat(48_000) }),
    });

    settle(t.send(transcribedC2), 2, 100_000);

    expect(warning(t)).toBeNull();
  });

  it("never compacts: after the warning, the next event still sends the whole conversation", () => {
    const t = answered(170_000).send(transcribedC2);

    const asked = t
      .getEffects()
      .filter((effect) => effect.type === "stream-reply")
      .at(-1);
    expect(asked?.entries.map((entry) => entry.kind)).toEqual([
      "brief",
      "reply",
      "clip-transcribed",
    ]);
    expect(warning(t)).toEqual({ percent: 85 });
  });

  it("goes away when the author clears the conversation", () => {
    const t = answered(170_000).send({ type: "clear-clicked" });

    expect(warning(t)).toBeNull();
  });

  it("survives a reload: the saved conversation keeps the last turn's usage", () => {
    const t = answered(170_000);
    const saved = t
      .getEffects()
      .filter((effect) => effect.type === "save-conversation")
      .at(-1);
    if (saved?.type !== "save-conversation") throw new Error("not saved");

    const reloaded = parseSavedFilmingAgentConversation(
      JSON.stringify(saved.conversation)
    );

    expect(warning(tester(reloaded))).toEqual({ percent: 85 });
  });

  describe("across Videos", () => {
    const savedAt = (inputTokens: number) => {
      const saved = answered(inputTokens)
        .getEffects()
        .filter((effect) => effect.type === "save-conversation")
        .at(-1);
      if (saved?.type !== "save-conversation") throw new Error("not saved");
      return parseSavedFilmingAgentConversation(
        JSON.stringify(saved.conversation)
      );
    };
    const otherVideo = { videoId: "v2", videoTitle: "Generics" };

    it("keeps the warning when the conversation carries into another Video", () => {
      expect(warning(tester(savedAt(170_000), otherVideo))).toEqual({
        percent: 85,
      });
    });

    it("counts the new Video's brief until its turn settles", () => {
      const t = tester(savedAt(150_000), otherVideo);
      expect(warning(t)).toBeNull();

      t.send({ type: "suggestions-opened" }).send({
        type: "editor-context-changed",
        context: context({ animatic: "x".repeat(48_000) }),
      });

      expect(t.getState().entries.at(-1)?.kind).toBe("now-on-video");
      expect(warning(t)).toEqual({ percent: 81 });
    });
  });

  it("loads a conversation saved before usage was kept, with no warning", () => {
    const reloaded = parseSavedFilmingAgentConversation(
      JSON.stringify({
        videoId: "v1",
        heard: { transcribed: [], clips: [], targetClipMockup: null },
        entries: [{ kind: "reply", text: "<suggestion>One.</suggestion>" }],
      })
    );

    expect(reloaded?.entries).toHaveLength(1);
    expect(warning(tester(reloaded))).toBeNull();
  });
});
