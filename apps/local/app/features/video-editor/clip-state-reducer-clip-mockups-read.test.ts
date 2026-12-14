import { fromPartial } from "@total-typescript/shoehorn";
import { describe, expect, it } from "vitest";
import {
  clipStateReducer,
  type ChapterOnDatabase,
  type ClipMockupOnTimeline,
  type ClipOnDatabase,
  type ClipOptimisticallyAdded,
  type DatabaseId,
  type FrontendId,
  type FrontendInsertionPoint,
  type TimelineItem,
} from "./clip-state-reducer";
import { getTimelineItems } from "./video-editor-selectors";
import { ReducerTester } from "@/test-utils/reducer-tester";

const brand = <T extends string>(s: string): T => s as T;
const id = (s: string) => brand<FrontendId>(s);

const clip = (name: string): ClipOnDatabase =>
  fromPartial({
    type: "on-database",
    frontendId: id(name),
    databaseId: brand<DatabaseId>(`db-${name}`),
    text: name,
  });

const clipBeingSaved = (name: string): ClipOptimisticallyAdded =>
  fromPartial({ type: "optimistically-added", frontendId: id(name) });

const chapter = (name: string): ChapterOnDatabase => ({
  type: "chapter-on-database",
  frontendId: id(name),
  databaseId: brand<DatabaseId>(`db-${name}`),
  name,
  rev: 0,
  insertionOrder: null,
});

const mockup = (
  name: string,
  overrides: Partial<ClipMockupOnTimeline> = {}
): ClipMockupOnTimeline => ({
  type: "clip-mockup",
  frontendId: id(name),
  clipMockupId: `db-${name}`,
  line: `The line of ${name}`,
  imageUrl: `/frames/${name}`,
  voiceStatus: "ready",
  voiceError: null,
  durationSeconds: 3,
  audioUrl: `/audio/${name}`,
  speechStartSeconds: 0,
  imageMissing: false,
  ...overrides,
});

const testerWith = (
  items: TimelineItem[],
  insertionPoint: FrontendInsertionPoint = { type: "end" }
) => {
  const state: clipStateReducer.State = {
    clipIdsWithTranscriptWords: new Set(),
    items,
    insertionPoint,
    insertionOrder: 0,
    error: null,
    sessions: [],
    clipTranscriptionJobs: {},
    jobEventCursor: 0,
    micOffsetRefusal: null,
  };
  return new ReducerTester(clipStateReducer, state);
};

const read = (items: TimelineItem[]): clipStateReducer.Action => ({
  type: "clip-mockups-read",
  items: items.map((item) => ({
    ...item,
    frontendId: id(`read-${item.frontendId}`),
  })),
});

const names = (state: clipStateReducer.State) =>
  getTimelineItems(state.items).map((item) => String(item.frontendId));

const permutations = <T>(list: readonly T[]): T[][] =>
  list.length === 0
    ? [[]]
    : list.flatMap((first, index) =>
        permutations(list.toSpliced(index, 1)).map((rest) => [first, ...rest])
      );

describe("Clip Mockups changed outside the editor", () => {
  it("changes nothing when the read says what the editor already shows", () => {
    const items = [chapter("ch"), clip("c1"), mockup("m1"), mockup("m2")];
    const tester = testerWith(items);
    const before = tester.getState();

    tester.send(read(items));

    expect(tester.getState()).toBe(before);
  });

  it("rewrites the line, redraws the frame and lands the voice in place", () => {
    const untouched = mockup("m2");
    const tester = testerWith([
      mockup("m1", {
        voiceStatus: "pending",
        durationSeconds: null,
        audioUrl: null,
      }),
      untouched,
    ]);
    const changed = {
      line: "A better line",
      imageUrl: "/frames/redrawn",
      voiceStatus: "ready",
      durationSeconds: 7,
      audioUrl: "/audio/new",
      speechStartSeconds: 0.3,
    } as const;

    tester.send(read([mockup("m1", changed), mockup("m2")]));

    expect(tester.getState().items[0]).toEqual(mockup("m1", changed));
    expect(tester.getState().items[1]).toBe(untouched);
  });

  it("adds a new Clip Mockup where the server has it", () => {
    const tester = testerWith([chapter("ch"), clip("c1"), clip("c2")]);

    tester.send(read([chapter("ch"), clip("c1"), mockup("new"), clip("c2")]));

    expect(names(tester.getState())).toEqual(["ch", "c1", "read-new", "c2"]);
  });

  it("adds one above everything else", () => {
    const tester = testerWith([clip("c1")]);

    tester.send(read([mockup("new"), clip("c1")]));

    expect(names(tester.getState())).toEqual(["read-new", "c1"]);
  });

  it("brings the new Chapter that new Clip Mockups were added with", () => {
    const tester = testerWith([chapter("one"), mockup("m1"), clip("c1")]);

    tester.send(
      read([
        chapter("one"),
        mockup("m1"),
        chapter("two"),
        mockup("m2"),
        mockup("m3"),
        clip("c1"),
      ])
    );

    expect(names(tester.getState())).toEqual([
      "one",
      "m1",
      "read-two",
      "read-m2",
      "read-m3",
      "c1",
    ]);
  });

  it("does not bring back a Chapter just deleted here", () => {
    const tester = testerWith([mockup("m1"), clip("c1")]);

    tester.send(
      read([chapter("gone"), mockup("m1", { line: "New" }), clip("c1")])
    );

    expect(names(tester.getState())).toEqual(["m1", "c1"]);
  });

  it("follows Clip Mockups from any order to any other", () => {
    const title = chapter("ch");
    const filmed = clip("c1");
    const orders = permutations([
      title,
      filmed,
      mockup("m1"),
      mockup("m2"),
      mockup("m3"),
    ]).filter((order) => order.indexOf(title) < order.indexOf(filmed));

    for (const from of orders) {
      for (const to of orders) {
        const tester = testerWith(from);
        tester.send(read(to));
        expect(names(tester.getState())).toEqual(
          to.map((item) => item.frontendId)
        );
      }
    }
  });

  it("takes a deleted one off, and moves the insertion point to the item above", () => {
    const tester = testerWith([clip("c1"), mockup("m1"), mockup("m2")], {
      type: "after-clip-mockup",
      frontendClipMockupId: id("m2"),
    });

    tester.send(read([clip("c1")]));

    expect(names(tester.getState())).toEqual(["c1"]);
    expect(tester.getState().insertionPoint).toEqual({
      type: "after-clip",
      frontendClipId: id("c1"),
    });
  });

  it("leaves the insertion point on a Clip Mockup that moved", () => {
    const insertionPoint = {
      type: "after-clip-mockup",
      frontendClipMockupId: id("m1"),
    } as const;
    const tester = testerWith([mockup("m1"), mockup("m2")], insertionPoint);

    tester.send(read([mockup("m2"), mockup("m1")]));

    expect(names(tester.getState())).toEqual(["m2", "m1"]);
    expect(tester.getState().insertionPoint).toEqual(insertionPoint);
  });

  it("leaves a Clip still being saved where it was filmed", () => {
    const tester = testerWith([
      mockup("m1"),
      clipBeingSaved("take"),
      mockup("m2"),
    ]);

    tester.send(
      read([mockup("m1"), mockup("m2", { line: "Rewritten" }), mockup("m3")])
    );

    expect(tester.getState().items.map((item) => item.frontendId)).toEqual([
      "m1",
      "take",
      "m2",
      "read-m3",
    ]);
  });

  it("keeps the editor's own order and text of Clips", () => {
    const tester = testerWith([clip("c2"), clip("c1"), mockup("m1")]);

    tester.send(
      read([{ ...clip("c1"), text: "stale" }, clip("c2"), mockup("m1")])
    );

    expect(names(tester.getState())).toEqual(["c2", "c1", "m1"]);
    expect(tester.getState().items[1]).toMatchObject({ text: "c1" });
  });

  it("keeps a deleted Clip Mockup in the Deleted panel", () => {
    const tester = testerWith([mockup("m1"), mockup("m2")]);
    tester.send({ type: "clips-deleted", clipIds: [id("m1")] });
    tester.send({ type: "clip-mockups-written" });

    tester.send(read([mockup("m2")]));

    expect(tester.getState().items).toEqual([
      mockup("m1", { shouldArchive: true }),
      mockup("m2"),
    ]);
  });

  it("shows a deleted Clip Mockup again once it is restored elsewhere", () => {
    const tester = testerWith([mockup("m1", { shouldArchive: true })]);

    tester.send(read([mockup("m1")]));

    expect(names(tester.getState())).toEqual(["m1"]);
  });
});

describe("a read that crosses the author's own edit", () => {
  const items = [mockup("m1"), mockup("m2")];

  it("does not undo a delete still being saved", () => {
    const tester = testerWith(items);
    tester.send({ type: "clips-deleted", clipIds: [id("m1")] });

    tester.send(read(items));
    expect(names(tester.getState())).toEqual(["m2"]);
  });

  it("does not undo a move still being saved", () => {
    const tester = testerWith(items);
    tester.send({ type: "move-clip", clipId: id("m1"), direction: "down" });

    tester.send(read(items));
    expect(names(tester.getState())).toEqual(["m2", "m1"]);

    tester.send({ type: "clip-mockups-written" });
    tester.send(read([mockup("m2"), mockup("m1"), mockup("m3")]));
    expect(names(tester.getState())).toEqual(["m2", "m1", "read-m3"]);
  });

  it("does not undo a restore still being saved", () => {
    const tester = testerWith([mockup("m1", { shouldArchive: true })]);
    tester.send({ type: "restore-clip", clipId: id("m1") });

    tester.send(read([]));
    expect(names(tester.getState())).toEqual(["m1"]);
  });

  it("waits for every edit being saved", () => {
    const tester = testerWith(items);
    tester.send({ type: "clips-deleted", clipIds: [id("m1")] });
    tester.send({ type: "clips-deleted", clipIds: [id("m2")] });
    tester.send({ type: "clip-mockups-written" });

    tester.send(read(items));
    expect(names(tester.getState())).toEqual([]);
  });

  it.each<clipStateReducer.Action>([
    {
      type: "clip-mockups-write-failed",
      effectType: "archive-clip-mockups",
      clipMockupIds: ["db-m1"],
      message: "failed",
      refused: false,
    },
    {
      type: "clip-mockup-move-failed",
      clipMockupId: "db-m1",
      direction: "down",
      message: "failed",
      refused: false,
    },
  ])("reads again after $type", (failure) => {
    const tester = testerWith(items);
    tester.send(
      failure.type === "clip-mockup-move-failed"
        ? { type: "move-clip", clipId: id("m1"), direction: "down" }
        : { type: "clips-deleted", clipIds: [id("m1")] }
    );
    tester.send(failure);

    tester.send(read(items));

    expect(names(tester.getState())).toEqual(["m1", "m2"]);
    expect(tester.getState().error).toMatchObject({ message: "failed" });
  });
});
