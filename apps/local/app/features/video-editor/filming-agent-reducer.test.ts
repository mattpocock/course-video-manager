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

const context = (
  overrides: Partial<filmingAgentReducer.EditorContext> = {}
): filmingAgentReducer.EditorContext => ({
  animatic: 'Mockup 1: "Hello"\nMockup 2: "Next"',
  targetClipMockup: 'Mockup 1: "Hello"',
  clips: ["So that's a type."],
  transcribed: [{ id: "c1", text: "So that's a type." }],
  ...overrides,
});

const runningStream = fromPartial<
  EffectEntity<filmingAgentReducer.State, filmingAgentReducer.Action>
>({ stop: () => {} });

const tester = () => {
  const t = new ReducerTester(
    filmingAgentStateReducer,
    createInitialFilmingAgentState({ videoId: "v1", videoTitle: "Unions" })
  );
  vi.mocked(t.getExec()).mockReturnValue(runningStream);
  return t;
};

const chunk = (turnId: number, text: string) => ({
  type: "reply-chunk-received" as const,
  turnId,
  text,
});

const brief = {
  kind: "brief",
  animatic: 'Mockup 1: "Hello"\nMockup 2: "Next"',
  targetClipMockup: 'Mockup 1: "Hello"',
  clips: ["So that's a type."],
} as const;

const opened = () =>
  tester()
    .send({ type: "editor-context-changed", context: context() })
    .send({ type: "suggestions-opened" });

const answered = (text: string) =>
  opened().send(chunk(1, text)).send({ type: "reply-finished", turnId: 1 });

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

const asked = (t: ReturnType<typeof tester>) =>
  t.getEffects().filter((effect) => effect.type === "stream-reply");

const teleprompterText = (t: ReturnType<typeof tester>) =>
  getFilmingAgentTeleprompterSuggestion(t.getState())?.text;

describe("the Filming Agent", () => {
  it("opening starts the conversation with the brief, and asks for a reply", () => {
    const t = tester()
      .send({ type: "editor-context-changed", context: context() })
      .send({ type: "suggestions-opened" });

    expect(t.getState().entries).toEqual([brief]);
    expect(asked(t)).toEqual([
      { type: "stream-reply", turnId: 1, videoId: "v1", entries: [brief] },
    ]);
  });

  it("opening before the editor reports where things stand waits for it, then opens with the brief", () => {
    const t = tester()
      .send({ type: "suggestions-opened" })
      .send({ type: "editor-context-changed", context: context() });

    expect(asked(t)).toEqual([
      { type: "stream-reply", turnId: 1, videoId: "v1", entries: [brief] },
    ]);
  });

  it("does nothing while closed, even when a Clip is transcribed", () => {
    const t = tester()
      .send({ type: "editor-context-changed", context: context() })
      .send({
        type: "editor-context-changed",
        context: context({
          clips: ["So that's a type.", "And this is a union."],
          transcribed: [
            { id: "c1", text: "So that's a type." },
            { id: "c2", text: "And this is a union." },
          ],
        }),
      });

    expect(asked(t)).toEqual([]);
    expect(t.getState().entries).toEqual([]);
    expect(getFilmingAgentTeleprompterSuggestion(t.getState())).toBeNull();
  });

  it("tells the Filming Agent of each Clip transcribed while open, and asks for a reply", () => {
    const t = tester()
      .send({ type: "editor-context-changed", context: context() })
      .send({ type: "suggestions-opened" })
      .send(chunk(1, "<suggestion>And now a union.</suggestion>"))
      .send({ type: "reply-finished", turnId: 1 })
      .send({
        type: "editor-context-changed",
        context: context({
          clips: ["So that's a type.", "And this is a union."],
          targetClipMockup: 'Mockup 2: "Next"',
          transcribed: [
            { id: "c1", text: "So that's a type." },
            { id: "c2", text: "And this is a union." },
          ],
        }),
      });

    const entries = [
      brief,
      { kind: "reply", text: "<suggestion>And now a union.</suggestion>" },
      {
        kind: "clip-transcribed",
        transcript: "And this is a union.",
        recentClips: ["So that's a type.", "And this is a union."],
        targetClipMockup: 'Mockup 2: "Next"',
      },
    ];
    expect(t.getState().entries).toEqual(entries);
    expect(asked(t).at(-1)).toEqual({
      type: "stream-reply",
      turnId: 2,
      videoId: "v1",
      entries,
    });
  });

  it("tells the Filming Agent when a Clip it heard is deleted, and asks for a reply", () => {
    const t = answered("<suggestion>And now a union.</suggestion>")
      .send(transcribedC2)
      .send(chunk(2, "<suggestion>Next.</suggestion>"))
      .send({ type: "reply-finished", turnId: 2 })
      .send({ type: "editor-context-changed", context: context() });

    expect(t.getState().entries.at(-1)).toEqual({
      kind: "clip-deleted",
      transcript: "And this is a union.",
    });
    expect(asked(t).at(-1)).toMatchObject({
      type: "stream-reply",
      turnId: 3,
    });
  });

  it("tells the Filming Agent of a Clip transcribed and deleted before its next turn, as a deleted take with its transcript", () => {
    const t = answered("<suggestion>And now a union.</suggestion>")
      .send(transcribedC2)
      .send({ type: "editor-context-changed", context: context() });

    expect(t.getState().entries.slice(2)).toEqual([
      {
        kind: "clip-transcribed",
        transcript: "And this is a union.",
        recentClips: ["So that's a type.", "And this is a union."],
        targetClipMockup: 'Mockup 1: "Hello"',
      },
      { kind: "clip-deleted", transcript: "And this is a union." },
    ]);
    expect(asked(t).at(-1)).toEqual({
      type: "stream-reply",
      turnId: 3,
      videoId: "v1",
      entries: t.getState().entries,
    });
  });

  it("tells the Filming Agent when the Insertion Point moves, with the Clips before it and the new target, and asks for a reply", () => {
    const t = answered("<suggestion>And now a union.</suggestion>").send({
      type: "editor-context-changed",
      context: context({ clips: [], targetClipMockup: 'Mockup 0: "Intro"' }),
    });

    expect(t.getState().entries.at(-1)).toEqual({
      kind: "insertion-point-moved",
      recentClips: [],
      targetClipMockup: 'Mockup 0: "Intro"',
    });
    expect(asked(t).at(-1)).toMatchObject({
      type: "stream-reply",
      turnId: 2,
    });
  });

  it("collapses a run of Insertion Point moves that no reply answered into the latest one", () => {
    const movedTo = (targetClipMockup: string) => ({
      type: "editor-context-changed" as const,
      context: context({ targetClipMockup }),
    });
    const t = answered("<suggestion>And now a union.</suggestion>")
      .send(movedTo('Mockup 2: "Next"'))
      .send(chunk(2, "<suggestion>Hal"))
      .send(movedTo('Mockup 3: "Later"'))
      .send({ type: "reply-failed", turnId: 3 })
      .send(movedTo('Mockup 4: "Last"'));

    expect(t.getState().entries.map((e) => e.kind)).toEqual([
      "brief",
      "reply",
      "insertion-point-moved",
    ]);
    expect(t.getState().entries.at(-1)).toMatchObject({
      targetClipMockup: 'Mockup 4: "Last"',
    });
    expect(asked(t).at(-1)).toMatchObject({
      type: "stream-reply",
      turnId: 4,
      entries: t.getState().entries,
    });
  });

  it("keeps a move that a reply answered, and tells the next one as a new event", () => {
    const t = answered("<suggestion>And now a union.</suggestion>")
      .send({
        type: "editor-context-changed",
        context: context({ targetClipMockup: 'Mockup 2: "Next"' }),
      })
      .send(chunk(2, "<suggestion>Next.</suggestion>"))
      .send({ type: "reply-finished", turnId: 2 })
      .send({ type: "editor-context-changed", context: context() });

    expect(t.getState().entries.map((e) => e.kind)).toEqual([
      "brief",
      "reply",
      "insertion-point-moved",
      "reply",
      "insertion-point-moved",
    ]);
  });

  it("asks nothing when the editor reports the same Clips again", () => {
    const t = tester()
      .send({ type: "editor-context-changed", context: context() })
      .send({ type: "suggestions-opened" })
      .send({ type: "editor-context-changed", context: context() });

    expect(asked(t)).toHaveLength(1);
    expect(t.getState().entries).toEqual([brief]);
  });

  describe("the teleprompter", () => {
    it("streams the Suggestion as its tag fills, and never what is outside it", () => {
      const t = opened().send(
        chunk(1, "You covered types. <suggestion>And now")
      );
      expect(teleprompterText(t)).toBe("And now");

      t.send(
        chunk(
          1,
          "You covered types. <suggestion>And now a **union**.</suggestion> Then the demo."
        )
      );
      expect(teleprompterText(t)).toBe("And now a **union**.");
    });

    it("closes a bold still open mid-stream, so it never shows as asterisks", () => {
      const t = opened().send(chunk(1, "<suggestion>And now a **uni"));
      expect(teleprompterText(t)).toBe("And now a **uni**");
    });

    it("keeps the previous Suggestion until the new reply's first tag opens, then shows it as a new one", () => {
      const t = answered("<suggestion>And now a union.</suggestion>");
      const first = getFilmingAgentTeleprompterSuggestion(t.getState())?.id;

      t.send(transcribedC2).send(chunk(2, "Good. <sugg"));
      expect(teleprompterText(t)).toBe("And now a union.");
      expect(getFilmingAgentTeleprompterSuggestion(t.getState())?.id).toBe(
        first
      );

      t.send(chunk(2, "Good. <suggestion>Next, the"));
      expect(teleprompterText(t)).toBe("Next, the");
      expect(getFilmingAgentTeleprompterSuggestion(t.getState())?.id).not.toBe(
        first
      );
    });

    it("clears when a reply finishes with no Suggestion", () => {
      const t = answered("<suggestion>And now a union.</suggestion>")
        .send(transcribedC2)
        .send(chunk(2, "Nothing to add."))
        .send({ type: "reply-finished", turnId: 2 });
      expect(teleprompterText(t)).toBe("");
    });

    it("shows the last few Clips before the Insertion Point above the Suggestion", () => {
      const t = answered("<suggestion>And now a union.</suggestion>");
      expect(
        getFilmingAgentTeleprompterSuggestion(t.getState())?.previousClips
      ).toEqual(["So that's a type."]);
    });
  });

  it("a newer turn cancels a reply still streaming: its late chunks are ignored, and its events go with the next turn", () => {
    const t = opened().send(chunk(1, "<suggestion>Hel"));
    t.send(transcribedC2);

    expect(t.getExec().stop).toHaveBeenCalledWith(runningStream);
    t.send(chunk(1, "<suggestion>Hello there.</suggestion>")).send({
      type: "reply-finished",
      turnId: 1,
    });
    expect(teleprompterText(t)).toBe("Hel");
    expect(t.getState().entries.map((e) => e.kind)).toEqual([
      "brief",
      "clip-transcribed",
    ]);
    expect(asked(t).at(-1)).toMatchObject({
      type: "stream-reply",
      turnId: 2,
      entries: [{ kind: "brief" }, { kind: "clip-transcribed" }],
    });
  });

  it("a failed reply keeps the conversation, and Refresh asks again", () => {
    const t = opened().send({ type: "reply-failed", turnId: 1 });
    expect(t.getState().turn?.status).toBe("failed");
    expect(t.getState().entries).toEqual([brief]);

    t.send({ type: "refresh-clicked" });
    expect(asked(t).at(-1)).toEqual({
      type: "stream-reply",
      turnId: 2,
      videoId: "v1",
      entries: [brief],
    });
  });

  describe("the author's messages", () => {
    it("a message joins the conversation and asks for a reply", () => {
      const t = answered("<suggestion>And now a union.</suggestion>").send({
        type: "message-sent",
        text: "  Keep it shorter.  ",
      });

      const entries = [
        brief,
        { kind: "reply", text: "<suggestion>And now a union.</suggestion>" },
        { kind: "author-message", text: "Keep it shorter." },
      ];
      expect(t.getState().entries).toEqual(entries);
      expect(asked(t).at(-1)).toEqual({
        type: "stream-reply",
        turnId: 2,
        videoId: "v1",
        entries,
      });
    });

    it("a message sent while a reply streams cancels it, and goes with the events into the next turn", () => {
      const t = opened()
        .send(chunk(1, "<suggestion>Hel"))
        .send({ type: "message-sent", text: "Start with the union." });

      expect(t.getExec().stop).toHaveBeenCalledWith(runningStream);
      expect(asked(t).at(-1)).toMatchObject({
        type: "stream-reply",
        turnId: 2,
        entries: [
          brief,
          { kind: "author-message", text: "Start with the union." },
        ],
      });
    });

    it("an empty message says nothing", () => {
      const t = answered("<suggestion>And now a union.</suggestion>");
      t.resetExec();
      t.send({ type: "message-sent", text: "   " });

      expect(t.getState().entries.map((e) => e.kind)).toEqual([
        "brief",
        "reply",
      ]);
      expect(asked(t)).toEqual([]);
    });

    it("says nothing while Suggestions are closed", () => {
      const t = answered("<suggestion>And now a union.</suggestion>").send({
        type: "suggestions-closed",
      });
      t.resetExec();
      t.send({ type: "message-sent", text: "Keep it shorter." });

      expect(t.getState().entries.map((e) => e.kind)).toEqual([
        "brief",
        "reply",
      ]);
      expect(asked(t)).toEqual([]);
    });
  });

  it("a failed turn keeps its events, and Retry asks again with them", () => {
    const t = answered("<suggestion>And now a union.</suggestion>")
      .send({ type: "message-sent", text: "Keep it shorter." })
      .send(transcribedC2)
      .send({ type: "reply-failed", turnId: 3 });
    expect(t.getState().turn?.status).toBe("failed");
    const kept = ["brief", "reply", "author-message", "clip-transcribed"];
    expect(t.getState().entries.map((e) => e.kind)).toEqual(kept);

    t.send({ type: "retry-clicked" });
    expect(t.getState().turn?.status).toBe("streaming");
    expect(asked(t).at(-1)).toMatchObject({
      type: "stream-reply",
      turnId: 4,
      entries: kept.map((kind) => ({ kind })),
    });
  });

  it("Retry does nothing unless a turn has failed", () => {
    const t = answered("<suggestion>And now a union.</suggestion>");
    t.resetExec();
    t.send({ type: "retry-clicked" });

    expect(asked(t)).toEqual([]);
    expect(t.getState().entries.map((e) => e.kind)).toEqual(["brief", "reply"]);
  });

  it("Refresh asks for a new reply to the latest turn, replacing the last reply", () => {
    const t = answered("<suggestion>And now a union.</suggestion>").send({
      type: "refresh-clicked",
    });
    expect(t.getState().entries).toEqual([brief]);
    expect(asked(t).at(-1)).toEqual({
      type: "stream-reply",
      turnId: 2,
      videoId: "v1",
      entries: [brief],
    });
  });

  it("closing stops the reply and takes the Suggestion off the teleprompter, and reopening carries on the same conversation", () => {
    const t = answered("<suggestion>And now a union.</suggestion>")
      .send(transcribedC2)
      .send({ type: "suggestions-closed" });
    expect(t.getExec().stop).toHaveBeenCalledWith(runningStream);
    expect(getFilmingAgentTeleprompterSuggestion(t.getState())).toBeNull();

    t.resetExec();
    vi.mocked(t.getExec()).mockReturnValue(runningStream);
    t.send({ type: "suggestions-opened" }).send(transcribedC2);
    expect(t.getState().entries.map((e) => e.kind)).toEqual([
      "brief",
      "reply",
      "clip-transcribed",
    ]);
    expect(asked(t)).toEqual([
      expect.objectContaining({ type: "stream-reply", turnId: 3 }),
    ]);
  });

  describe("opening after Suggestions were closed", () => {
    const reopened = () => {
      const t = answered("<suggestion>And now a union.</suggestion>").send({
        type: "suggestions-closed",
      });
      t.resetExec();
      vi.mocked(t.getExec()).mockReturnValue(runningStream);
      return t;
    };

    it("catches the Filming Agent up on everything that changed while closed, as one event", () => {
      const t = reopened()
        .send(transcribedC2)
        .send({ type: "suggestions-opened" })
        .send({
          type: "editor-context-changed",
          context: context({
            clips: ["And this is a union.", "And an intersection."],
            targetClipMockup: 'Mockup 2: "Next"',
            transcribed: [
              { id: "c2", text: "And this is a union." },
              { id: "c3", text: "And an intersection." },
            ],
          }),
        });

      expect(t.getState().entries).toEqual([
        brief,
        { kind: "reply", text: "<suggestion>And now a union.</suggestion>" },
        {
          kind: "insertion-point-moved",
          recentClips: ["And this is a union.", "And an intersection."],
          targetClipMockup: 'Mockup 2: "Next"',
        },
      ]);
      expect(asked(t)).toEqual([
        {
          type: "stream-reply",
          turnId: 2,
          videoId: "v1",
          entries: t.getState().entries,
        },
      ]);
    });

    it("asks nothing when nothing changed while closed", () => {
      const t = reopened()
        .send({ type: "suggestions-opened" })
        .send({ type: "editor-context-changed", context: context() });

      expect(asked(t)).toEqual([]);
      expect(t.getState().entries.map((e) => e.kind)).toEqual([
        "brief",
        "reply",
      ]);
    });

    it("hears what changes after catching up as events again", () => {
      const t = reopened()
        .send({ type: "suggestions-opened" })
        .send({ type: "editor-context-changed", context: context() })
        .send(transcribedC2);

      expect(t.getState().entries.map((e) => e.kind)).toEqual([
        "brief",
        "reply",
        "clip-transcribed",
      ]);
    });
  });
});
