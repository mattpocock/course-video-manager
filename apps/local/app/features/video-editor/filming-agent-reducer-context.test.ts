import { describe, expect, it, vi } from "vitest";
import { fromPartial } from "@total-typescript/shoehorn";
import type { EffectEntity } from "use-effect-reducer";
import { ReducerTester } from "@/test-utils/reducer-tester";
import {
  createInitialFilmingAgentState,
  filmingAgentStateReducer,
  type filmingAgentReducer,
} from "./filming-agent-reducer";
import { parseSavedFilmingAgentConversation } from "./filming-agent-conversation-storage";

const ANIMATIC = 'Mockup 1: "Hello"\nMockup 2: "Next"';

const context = (
  overrides: Partial<filmingAgentReducer.EditorContext> = {}
): filmingAgentReducer.EditorContext => ({
  animatic: ANIMATIC,
  targetClipMockup: 'Mockup 1: "Hello"',
  clips: ["So that's a type."],
  transcribed: [{ id: "c1", text: "So that's a type." }],
  ...overrides,
});

const runningStream = fromPartial<
  EffectEntity<filmingAgentReducer.State, filmingAgentReducer.Action>
>({ stop: () => {} });

const NONE_TICKED = { animatic: true, diagram: false, previousVideo: false };

const tester = (
  init: Partial<Parameters<typeof createInitialFilmingAgentState>[0]> = {}
) => {
  const t = new ReducerTester(
    filmingAgentStateReducer,
    createInitialFilmingAgentState({
      videoId: "v1",
      videoTitle: "Unions",
      ...init,
    })
  );
  vi.mocked(t.getExec()).mockReturnValue(runningStream);
  return t;
};

const brief = {
  kind: "brief",
  animatic: ANIMATIC,
  targetClipMockup: 'Mockup 1: "Hello"',
  clips: ["So that's a type."],
} as const;

const listed = {
  type: "repo-files-listed" as const,
  videoId: "v1",
  files: [
    { path: "src/a.ts", size: 40 },
    { path: "src/b.ts", size: 80 },
  ],
};

const open = (t: ReturnType<typeof tester>) =>
  t
    .send({ type: "editor-context-changed", context: context() })
    .send({ type: "suggestions-opened" });

const answer = (t: ReturnType<typeof tester>, turnId: number) =>
  t
    .send({
      type: "reply-chunk-received",
      turnId,
      text: `<suggestion>Turn ${turnId}.</suggestion>`,
    })
    .send({ type: "reply-finished", turnId });

const answered = () => answer(open(tester({ included: NONE_TICKED })), 1);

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

const streams = (t: ReturnType<typeof tester>) =>
  t.getEffects().filter((effect) => effect.type === "stream-reply");

describe("the Filming Agent's context", () => {
  describe("the opening", () => {
    it("carries the ticked Diagram, the previous Video and the picked repo files, after the brief", () => {
      const t = tester({
        previousVideoClips: ["Last time, types.", "See you next time."],
        pickedFiles: ["src/a.ts"],
      })
        .send(listed)
        .send({ type: "diagram-text-changed", text: "Box A\nBox B" });
      open(t);

      const entries = [
        brief,
        { kind: "context", source: "diagram", text: "Box A\nBox B" },
        {
          kind: "context",
          source: "previous-video",
          text: "Last time, types.\nSee you next time.",
        },
        { kind: "repo-files", paths: ["src/a.ts"], files: null },
      ];
      expect(t.getState().entries).toEqual(entries);
      expect(streams(t)).toEqual([
        { type: "stream-reply", turnId: 1, videoId: "v1", entries },
      ]);
    });

    it("leaves out a source that is unticked or empty", () => {
      const t = tester({
        included: NONE_TICKED,
        previousVideoClips: ["Last time, types."],
      }).send({ type: "diagram-text-changed", text: "Box A" });
      open(t);

      expect(t.getState().entries).toEqual([brief]);
    });

    it("leaves out the previous Video once enough Clips are before the Insertion Point", () => {
      const t = tester({ previousVideoClips: ["Last time, types."] }).send({
        type: "editor-context-changed",
        context: context({ clips: ["1", "2", "3", "4", "5"] }),
      });
      t.send({ type: "suggestions-opened" });

      expect(t.getState().entries.map((e) => e.kind)).toEqual(["brief"]);
    });
  });

  it("ticking a source appends it at the bottom and asks for no reply; it goes with the next turn", () => {
    const t = answered().send({ type: "diagram-text-changed", text: "Box A" });
    t.resetExec();
    vi.mocked(t.getExec()).mockReturnValue(runningStream);

    t.send({ type: "source-toggled", source: "diagram" });

    expect(t.getState().entries.at(-1)).toEqual({
      kind: "context",
      source: "diagram",
      text: "Box A",
    });
    expect(t.getEffects()).toEqual([
      {
        type: "store-included-sources",
        included: { animatic: true, diagram: true, previousVideo: false },
      },
      {
        type: "save-conversation",
        conversation: {
          videoId: "v1",
          heard: t.getState().heard,
          entries: t.getState().entries,
        },
      },
    ]);

    t.send(transcribedC2);
    expect(
      streams(t)
        .at(-1)
        ?.entries.map((e) => e.kind)
    ).toEqual(["brief", "reply", "context", "clip-transcribed"]);
  });

  it("unticking a source takes nothing back", () => {
    const t = answered()
      .send({ type: "diagram-text-changed", text: "Box A" })
      .send({ type: "source-toggled", source: "diagram" });
    answer(t.send(transcribedC2), 2);
    const before = t.getState().entries;

    t.send({ type: "source-toggled", source: "diagram" });

    expect(t.getState().entries).toEqual(before);
    expect(t.getState().included.diagram).toBe(false);
  });

  describe("the Diagram's text", () => {
    const diagramTicked = () =>
      answer(open(tester({ included: { ...NONE_TICKED, diagram: true } })), 1);

    it("a change is appended and asks for no reply", () => {
      const t = diagramTicked();
      const streamsBefore = streams(t).length;

      t.send({ type: "diagram-text-changed", text: "Box A" });

      expect(t.getState().entries.at(-1)).toEqual({
        kind: "context",
        source: "diagram",
        text: "Box A",
      });
      expect(streams(t).length).toBe(streamsBefore);
    });

    it("changes before the next turn collapse into the latest", () => {
      const t = diagramTicked()
        .send({ type: "diagram-text-changed", text: "Box" })
        .send({ type: "diagram-text-changed", text: "Box A" })
        .send({ type: "diagram-text-changed", text: "Box A, Box B" });

      expect(t.getState().entries.filter((e) => e.kind === "context")).toEqual([
        { kind: "context", source: "diagram", text: "Box A, Box B" },
      ]);
    });

    it("once sent, its entry never changes: a later change is a new entry", () => {
      const t = diagramTicked()
        .send({ type: "diagram-text-changed", text: "Box A" })
        .send(transcribedC2)
        .send({ type: "diagram-text-changed", text: "Box A, Box B" });

      expect(t.getState().entries.filter((e) => e.kind === "context")).toEqual([
        { kind: "context", source: "diagram", text: "Box A" },
        { kind: "context", source: "diagram", text: "Box A, Box B" },
      ]);
    });

    it("changing back to the text already in the conversation adds nothing", () => {
      const t = diagramTicked()
        .send({ type: "diagram-text-changed", text: "Box A" })
        .send(transcribedC2);
      answer(t, 2);
      const before = t.getState().entries;

      t.send({ type: "diagram-text-changed", text: "Box A, Box B" }).send({
        type: "diagram-text-changed",
        text: "Box A",
      });

      expect(t.getState().entries).toEqual(before);
    });

    it("a change while the Diagram is unticked adds nothing", () => {
      const t = answered();
      const before = t.getState().entries;

      t.send({ type: "diagram-text-changed", text: "Box A" });

      expect(t.getState().entries).toEqual(before);
    });
  });

  it("a changed Animatic is appended and asks for no reply", () => {
    const t = answered();
    const streamsBefore = streams(t).length;
    const animatic = 'Mockup 1: "Hello"\nMockup 2: "Next, but better"';

    t.send({ type: "editor-context-changed", context: context({ animatic }) });

    expect(t.getState().entries.at(-1)).toEqual({
      kind: "context",
      source: "animatic",
      text: animatic,
    });
    expect(streams(t).length).toBe(streamsBefore);
  });

  describe("repo files", () => {
    it("picking appends only the newly picked files, and asks for no reply", () => {
      const t = answered().send(listed);
      t.send({ type: "repo-files-picked", paths: ["src/a.ts"] });
      t.send(transcribedC2);
      answer(t, 2);
      const streamsBefore = streams(t).length;

      t.send({ type: "repo-files-picked", paths: ["src/a.ts", "src/b.ts"] });

      expect(
        t.getState().entries.filter((e) => e.kind === "repo-files")
      ).toEqual([
        { kind: "repo-files", paths: ["src/a.ts"], files: null },
        { kind: "repo-files", paths: ["src/b.ts"], files: null },
      ]);
      expect(streams(t).length).toBe(streamsBefore);
      expect(
        t
          .getEffects()
          .filter((e) => e.type === "store-picked-files")
          .at(-1)
      ).toEqual({
        type: "store-picked-files",
        videoId: "v1",
        paths: ["src/a.ts", "src/b.ts"],
      });
    });

    it("unpicking takes nothing back, and a file the Video doesn't have is not sent", () => {
      const t = answered().send(listed);
      t.send({ type: "repo-files-picked", paths: ["src/a.ts", "gone.ts"] });
      t.send(transcribedC2);
      const before = t.getState().entries;

      t.send({ type: "repo-files-picked", paths: [] });

      expect(before.filter((e) => e.kind === "repo-files")).toEqual([
        { kind: "repo-files", paths: ["src/a.ts"], files: null },
      ]);
      expect(t.getState().entries).toEqual(before);
    });

    it("the text the server read for them is kept, and sent unchanged with every later turn", () => {
      const t = answered().send(listed);
      t.send({ type: "repo-files-picked", paths: ["src/a.ts"] });
      t.send(transcribedC2);
      const index = t
        .getState()
        .entries.findIndex((e) => e.kind === "repo-files");

      t.send({
        type: "context-resolved",
        index,
        paths: ["src/a.ts"],
        files: [{ path: "src/a.ts", content: "export const a = 1;" }],
      });
      answer(t, 2);
      t.send({ type: "message-sent", text: "Shorter, please." });

      expect(streams(t).at(-1)?.entries[index]).toEqual({
        kind: "repo-files",
        paths: ["src/a.ts"],
        files: [{ path: "src/a.ts", content: "export const a = 1;" }],
      });
    });
  });

  it("context added while a reply streams goes after that reply, with the next turn", () => {
    const t = open(tester({ included: { ...NONE_TICKED, diagram: true } }));
    t.send({ type: "diagram-text-changed", text: "Box A" });
    answer(t, 1);

    expect(t.getState().entries).toEqual([
      brief,
      { kind: "reply", text: "<suggestion>Turn 1.</suggestion>" },
      { kind: "context", source: "diagram", text: "Box A" },
    ]);
  });

  it("Refresh replaces the last reply even with context added after it", () => {
    const t = answer(
      open(tester({ included: { ...NONE_TICKED, diagram: true } })),
      1
    ).send({ type: "diagram-text-changed", text: "Box A" });

    t.send({ type: "refresh-clicked" });

    expect(streams(t).at(-1)?.entries).toEqual([
      brief,
      { kind: "context", source: "diagram", text: "Box A" },
    ]);
  });

  it("adds nothing while closed, and reopening appends what changed, asking for no reply", () => {
    const t = answer(
      open(tester({ included: { ...NONE_TICKED, diagram: true } })),
      1
    ).send({ type: "suggestions-closed" });
    const streamsBefore = streams(t).length;

    t.send({ type: "diagram-text-changed", text: "Box A" });
    expect(t.getState().entries.map((e) => e.kind)).toEqual(["brief", "reply"]);

    t.send({ type: "suggestions-opened" });
    expect(t.getState().entries.at(-1)).toEqual({
      kind: "context",
      source: "diagram",
      text: "Box A",
    });
    expect(streams(t).length).toBe(streamsBefore);
  });

  it("the context entries, with the text the server read, are saved and load back", () => {
    const t = answered().send(listed);
    t.send({ type: "repo-files-picked", paths: ["src/a.ts"] });
    t.send(transcribedC2);
    const index = t
      .getState()
      .entries.findIndex((e) => e.kind === "repo-files");
    t.send({
      type: "context-resolved",
      index,
      paths: ["src/a.ts"],
      files: [{ path: "src/a.ts", content: "export const a = 1;" }],
    });
    const saved = t
      .getEffects()
      .filter((e) => e.type === "save-conversation")
      .at(-1);
    if (saved?.type !== "save-conversation") throw new Error("not saved");

    expect(
      parseSavedFilmingAgentConversation(JSON.stringify(saved.conversation))
        ?.entries
    ).toEqual(t.getState().entries);
  });
});
