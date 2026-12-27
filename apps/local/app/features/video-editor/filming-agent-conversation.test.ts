import { describe, expect, it, vi } from "vitest";
import { fromPartial } from "@total-typescript/shoehorn";
import type { EffectEntity } from "use-effect-reducer";
import { ReducerTester } from "@/test-utils/reducer-tester";
import {
  createInitialFilmingAgentState,
  getFilmingAgentTeleprompterSuggestion,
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

const brief = {
  kind: "brief",
  animatic: 'Mockup 1: "Hello"',
  targetClipMockup: 'Mockup 1: "Hello"',
  clips: ["So that's a type."],
} as const;

const heardC1: filmingAgentReducer.Heard = {
  transcribed: [{ id: "c1", text: "So that's a type." }],
  clips: ["So that's a type."],
  targetClipMockup: 'Mockup 1: "Hello"',
};

const runningStream = fromPartial<
  EffectEntity<filmingAgentReducer.State, filmingAgentReducer.Action>
>({ stop: () => {} });

const tester = (saved?: filmingAgentReducer.SavedConversation | null) => {
  const t = new ReducerTester(
    filmingAgentStateReducer,
    createInitialFilmingAgentState({
      videoId: "v1",
      videoTitle: "Unions",
      saved,
    })
  );
  vi.mocked(t.getExec()).mockReturnValue(runningStream);
  return t;
};

const chunk = (turnId: number, text: string) => ({
  type: "reply-chunk-received" as const,
  turnId,
  text,
});

const opened = (saved?: filmingAgentReducer.SavedConversation | null) =>
  tester(saved)
    .send({ type: "editor-context-changed", context: context() })
    .send({ type: "suggestions-opened" });

const reply = {
  kind: "reply",
  text: "<suggestion>And now a union.</suggestion>",
} as const;

describe("the saved Filming Agent Conversation", () => {
  it("is saved when the brief opens it and when a reply settles, not while it streams", () => {
    const t = opened()
      .send(chunk(1, "<suggestion>And now"))
      .send(chunk(1, reply.text))
      .send({ type: "reply-finished", turnId: 1 });

    expect(t.getEffects().filter((e) => e.type !== "stream-reply")).toEqual([
      {
        type: "save-conversation",
        conversation: { videoId: "v1", heard: heardC1, entries: [brief] },
      },
      {
        type: "save-conversation",
        conversation: {
          videoId: "v1",
          heard: heardC1,
          entries: [brief, reply],
        },
      },
    ]);
  });

  it("is saved when an event is added", () => {
    const t = opened()
      .send(chunk(1, reply.text))
      .send({ type: "reply-finished", turnId: 1 })
      .send({
        type: "editor-context-changed",
        context: context({
          transcribed: [
            { id: "c1", text: "So that's a type." },
            { id: "c2", text: "And a union." },
          ],
        }),
      });

    expect(t.getEffects().at(-1)).toMatchObject({
      type: "save-conversation",
      conversation: {
        heard: { transcribed: [{ id: "c1" }, { id: "c2" }] },
        entries: [
          { kind: "brief" },
          { kind: "reply" },
          { kind: "clip-transcribed" },
        ],
      },
    });
  });

  it("loads after a reload: opening carries on with it and asks nothing, and the teleprompter shows its last Suggestion", () => {
    const t = opened({
      videoId: "v1",
      heard: heardC1,
      entries: [brief, reply],
    }).send({ type: "editor-context-changed", context: context() });

    expect(t.getState().entries).toEqual([brief, reply]);
    expect(t.getEffects()).toEqual([]);
    expect(getFilmingAgentTeleprompterSuggestion(t.getState())?.text).toBe(
      "And now a union."
    );
  });

  it("loaded, still hears a Clip transcribed after the reload as an event", () => {
    const t = opened({
      videoId: "v1",
      heard: heardC1,
      entries: [brief, reply],
    })
      .send({ type: "editor-context-changed", context: context() })
      .send({
        type: "editor-context-changed",
        context: context({
          transcribed: [
            { id: "c1", text: "So that's a type." },
            { id: "c2", text: "And a union." },
          ],
        }),
      });

    expect(t.getState().entries.map((e) => e.kind)).toEqual([
      "brief",
      "reply",
      "clip-transcribed",
    ]);
    expect(t.getEffects().at(-2)).toMatchObject({
      type: "stream-reply",
      turnId: 1,
    });
  });

  describe("across Videos", () => {
    const fromV0: filmingAgentReducer.SavedConversation = {
      videoId: "v0",
      heard: {
        transcribed: [{ id: "old", text: "Old." }],
        clips: ["Old."],
        targetClipMockup: null,
      },
      entries: [brief, reply],
    };

    const nowOnUnions = {
      kind: "now-on-video",
      video: "Unions",
      animatic: brief.animatic,
      targetClipMockup: brief.targetClipMockup,
      clips: brief.clips,
    } as const;

    it('opening another Video keeps the conversation and adds a "now on Video X" brief of it, which gets a reply', () => {
      const t = opened(fromV0);
      expect(getFilmingAgentTeleprompterSuggestion(t.getState())?.text).toBe(
        ""
      );

      t.send({ type: "editor-context-changed", context: context() });
      expect(t.getState().entries).toEqual([brief, reply, nowOnUnions]);
      expect(t.getEffects()).toEqual([
        {
          type: "stream-reply",
          turnId: 1,
          videoId: "v1",
          entries: [brief, reply, nowOnUnions],
        },
        {
          type: "save-conversation",
          conversation: {
            videoId: "v1",
            heard: heardC1,
            entries: [brief, reply, nowOnUnions],
          },
        },
      ]);
    });

    it('after the "now on Video X" brief, hears the new Video\'s Clips as events', () => {
      const t = opened(fromV0)
        .send({ type: "editor-context-changed", context: context() })
        .send(chunk(1, reply.text))
        .send({ type: "reply-finished", turnId: 1 })
        .send({
          type: "editor-context-changed",
          context: context({
            transcribed: [
              { id: "c1", text: "So that's a type." },
              { id: "c2", text: "And a union." },
            ],
          }),
        });

      expect(t.getState().entries.map((e) => e.kind)).toEqual([
        "brief",
        "reply",
        "now-on-video",
        "reply",
        "clip-transcribed",
      ]);
    });

    it("the new Video's brief carries its own Animatic once, and a ticked Diagram rides with it", () => {
      const t = new ReducerTester(
        filmingAgentStateReducer,
        createInitialFilmingAgentState({
          videoId: "v1",
          videoTitle: "Unions",
          saved: fromV0,
          included: { animatic: true, diagram: true, previousVideo: false },
        })
      );
      vi.mocked(t.getExec()).mockReturnValue(runningStream);
      t.send({ type: "diagram-text-changed", text: "A -> B" })
        .send({ type: "suggestions-opened" })
        .send({
          type: "editor-context-changed",
          context: context({ animatic: 'Mockup 1: "Unions"' }),
        });

      expect(t.getState().entries.slice(2)).toEqual([
        { ...nowOnUnions, animatic: 'Mockup 1: "Unions"' },
        { kind: "context", source: "diagram", text: "A -> B" },
      ]);
    });

    it("says nothing about the new Video while Suggestions are closed, and briefs it when they open", () => {
      const t = tester(fromV0).send({
        type: "editor-context-changed",
        context: context(),
      });
      expect(t.getState().entries).toEqual([brief, reply]);
      expect(t.getEffects()).toEqual([]);

      t.send({ type: "suggestions-opened" }).send({
        type: "editor-context-changed",
        context: context(),
      });
      expect(t.getState().entries.at(-1)).toEqual(nowOnUnions);
    });
  });

  describe("Clear", () => {
    it("ends the conversation and deletes it from storage, and the next opening starts with a fresh brief", () => {
      const t = tester({
        videoId: "v1",
        heard: heardC1,
        entries: [brief, reply],
      }).send({ type: "clear-clicked" });

      expect(t.getState().entries).toEqual([]);
      expect(t.getEffects()).toEqual([{ type: "forget-conversation" }]);

      t.send({ type: "editor-context-changed", context: context() }).send({
        type: "suggestions-opened",
      });
      expect(t.getState().entries).toEqual([brief]);
      expect(t.getEffects().at(-2)).toEqual({
        type: "stream-reply",
        turnId: 1,
        videoId: "v1",
        entries: [brief],
      });
    });

    it("while open, stops the reply, takes the Suggestion off the teleprompter and starts again with a fresh brief", () => {
      const t = opened()
        .send(chunk(1, reply.text))
        .send({ type: "reply-finished", turnId: 1 })
        .send({ type: "editor-context-changed", context: context() })
        .send({ type: "refresh-clicked" })
        .send(chunk(2, "<suggestion>Half"));
      t.resetExec();
      vi.mocked(t.getExec()).mockReturnValue(runningStream);

      t.send({ type: "clear-clicked" });

      expect(t.getExec().stop).toHaveBeenCalledWith(runningStream);
      expect(t.getState().entries).toEqual([brief]);
      expect(getFilmingAgentTeleprompterSuggestion(t.getState())?.text).toBe(
        ""
      );
      expect(t.getEffects()).toEqual([
        { type: "stream-reply", turnId: 3, videoId: "v1", entries: [brief] },
        {
          type: "save-conversation",
          conversation: {
            videoId: "v1",
            heard: heardC1,
            entries: [brief],
          },
        },
      ]);
    });
  });
});

describe("reading the saved conversation back", () => {
  const saved: filmingAgentReducer.SavedConversation = {
    videoId: "v1",
    heard: heardC1,
    entries: [brief, reply],
  };

  it("reads back what was saved", () => {
    expect(parseSavedFilmingAgentConversation(JSON.stringify(saved))).toEqual(
      saved
    );
  });

  it('reads back every entry kind: Clips deleted, Insertion Point moves, the author\'s messages and "now on Video X" too', () => {
    const everyKind: filmingAgentReducer.SavedConversation = {
      ...saved,
      entries: [
        brief,
        reply,
        { kind: "author-message", text: "Keep it short." },
        { kind: "clip-deleted", transcript: "So that's a type." },
        {
          kind: "insertion-point-moved",
          recentClips: ["So that's a type."],
          targetClipMockup: null,
        },
        {
          kind: "clip-transcribed",
          transcript: "And a union.",
          recentClips: ["And a union."],
          targetClipMockup: 'Mockup 1: "Hello"',
        },
        reply,
        {
          kind: "now-on-video",
          video: "Unions",
          animatic: brief.animatic,
          targetClipMockup: null,
          clips: [],
        },
      ],
    };
    expect(
      parseSavedFilmingAgentConversation(JSON.stringify(everyKind))
    ).toEqual(everyKind);
  });

  it("reads nothing saved, unreadable or hand-edited as no conversation", () => {
    for (const raw of [
      null,
      "not json",
      "[]",
      JSON.stringify({ ...saved, entries: "brief" }),
      JSON.stringify({ ...saved, entries: [{ text: "no kind" }] }),
      JSON.stringify({ ...saved, heard: { ...heardC1, clips: [1] } }),
      JSON.stringify({ ...saved, entries: [{ kind: "clip-deleted" }] }),
      JSON.stringify({ heard: heardC1, entries: [] }),
    ]) {
      expect(parseSavedFilmingAgentConversation(raw)).toBeNull();
    }
  });
});
