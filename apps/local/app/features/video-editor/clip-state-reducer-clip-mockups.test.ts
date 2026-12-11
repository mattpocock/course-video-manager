import { fromPartial } from "@total-typescript/shoehorn";
import { describe, expect, it } from "vitest";
import {
  clipStateReducer,
  type ChapterOnDatabase,
  type ClipMockupOnTimeline,
  type ClipOnDatabase,
  type DatabaseId,
  type FrontendId,
  type TimelineItem,
} from "./clip-state-reducer";
import { defaultInsertionPoint } from "./insert-at-point";
import { ReducerTester } from "@/test-utils/reducer-tester";

const brand = <T extends string>(s: string): T => s as T;
const id = (s: string) => brand<FrontendId>(s);

const clip = (frontendId: string): ClipOnDatabase =>
  fromPartial({
    type: "on-database",
    frontendId: id(frontendId),
    databaseId: brand<DatabaseId>(`db-${frontendId}`),
    pauseType: "none",
    text: frontendId,
  });

const chapter = (frontendId: string): ChapterOnDatabase => ({
  type: "chapter-on-database",
  frontendId: id(frontendId),
  databaseId: brand<DatabaseId>(`db-${frontendId}`),
  name: frontendId,
  rev: 0,
  insertionOrder: null,
});

const mockup = (frontendId: string): ClipMockupOnTimeline => ({
  type: "clip-mockup",
  frontendId: id(frontendId),
  clipMockupId: `db-${frontendId}`,
  line: `The line of ${frontendId}`,
  imageUrl: `/api/clip-mockups/db-${frontendId}/image`,
  voiceStatus: "ready",
  voiceError: null,
  durationSeconds: 3,
  audioUrl: `/api/clip-mockups/db-${frontendId}/audio`,
  speechStartSeconds: 0,
  imageMissing: false,
});

const stateWith = (
  items: TimelineItem[],
  overrides: Partial<clipStateReducer.State> = {}
): clipStateReducer.State => ({
  clipIdsWithTranscriptWords: new Set(),
  items,
  insertionPoint: { type: "end" },
  insertionOrder: 0,
  error: null,
  sessions: [],
  clipTranscriptionJobs: {},
  jobEventCursor: 0,
  micOffsetRefusal: null,
  ...overrides,
});

const ids = (state: clipStateReducer.State) =>
  state.items.map((item) => String(item.frontendId));

describe("Clip Mockups on the editor's timeline", () => {
  describe("the insertion point never names a Clip Mockup", () => {
    it("inserting before a Clip that follows Clip Mockups lands after the item above them", () => {
      const tester = new ReducerTester(
        clipStateReducer,
        stateWith([chapter("A"), clip("c1"), mockup("m1"), clip("c2")])
      );

      tester.send({ type: "set-insertion-point-before", clipId: id("c2") });

      expect(tester.getState().insertionPoint).toEqual({
        type: "after-clip",
        frontendClipId: id("c1"),
      });
    });

    it("inserting before a Clip under a Chapter's Clip Mockups lands after the Chapter", () => {
      const tester = new ReducerTester(
        clipStateReducer,
        stateWith([chapter("A"), mockup("m1"), mockup("m2"), clip("c1")])
      );

      tester.send({ type: "set-insertion-point-before", clipId: id("c1") });

      expect(tester.getState().insertionPoint).toEqual({
        type: "after-chapter",
        frontendChapterId: id("A"),
      });
    });

    it("inserting before a Clip under Clip Mockups that open the Video lands at the start", () => {
      const tester = new ReducerTester(
        clipStateReducer,
        stateWith([mockup("m1"), clip("c1")])
      );

      tester.send({ type: "set-insertion-point-before", clipId: id("c1") });

      expect(tester.getState().insertionPoint).toEqual({ type: "start" });
    });

    it("inserting after a Clip Mockup lands after the item above it", () => {
      const tester = new ReducerTester(
        clipStateReducer,
        stateWith([clip("c1"), mockup("m1"), clip("c2")])
      );

      tester.send({ type: "set-insertion-point-after", clipId: id("m1") });

      expect(tester.getState().insertionPoint).toEqual({
        type: "after-clip",
        frontendClipId: id("c1"),
      });
    });

    it("deleting the Clip at the insertion point steps back past Clip Mockups", () => {
      const tester = new ReducerTester(
        clipStateReducer,
        stateWith([chapter("A"), mockup("m1"), clip("c1")], {
          insertionPoint: { type: "after-clip", frontendClipId: id("c1") },
        })
      );

      tester.send({ type: "delete-latest-inserted-clip" });

      expect(tester.getState().insertionPoint).toEqual({
        type: "after-chapter",
        frontendChapterId: id("A"),
      });
    });
  });

  describe("the default insertion point", () => {
    it("is after the first Chapter with no Clip, even when it holds Clip Mockups", () => {
      expect(
        defaultInsertionPoint([
          chapter("A"),
          clip("c1"),
          chapter("B"),
          mockup("m1"),
          mockup("m2"),
          chapter("C"),
        ])
      ).toEqual({ type: "after-chapter", frontendChapterId: id("B") });
    });

    it("passes a Chapter whose Clips sit after its Clip Mockups", () => {
      expect(
        defaultInsertionPoint([chapter("A"), mockup("m1"), clip("c1")])
      ).toEqual({ type: "end" });
    });
  });

  describe("Stream Deck delete at the end", () => {
    it("deletes the last Clip, not the Clip Mockups after it", () => {
      const tester = new ReducerTester(
        clipStateReducer,
        stateWith([clip("c1"), mockup("m1")])
      );

      tester.send({ type: "delete-latest-inserted-clip" });

      expect(tester.getEffects()).toEqual([
        expect.objectContaining({
          type: "archive-clips",
          clipIds: ["db-c1"],
        }),
      ]);
    });
  });

  describe("moving", () => {
    it("a Clip steps past one Clip Mockup", () => {
      const tester = new ReducerTester(
        clipStateReducer,
        stateWith([clip("c1"), mockup("m1"), mockup("m2")])
      );

      tester.send({ type: "move-clip", clipId: id("c1"), direction: "down" });

      expect(ids(tester.getState())).toEqual(["m1", "c1", "m2"]);
      expect(tester.getEffects()).toEqual([
        { type: "reorder-clip", clipId: "db-c1", direction: "down" },
      ]);
    });

    it("a Chapter carries the Clip Mockups straight under it past the Chapter above, as the server does", () => {
      const tester = new ReducerTester(
        clipStateReducer,
        stateWith([
          chapter("A"),
          mockup("a1"),
          mockup("a2"),
          chapter("B"),
          mockup("b1"),
        ])
      );

      tester.send({ type: "move-clip", clipId: id("B"), direction: "up" });

      expect(ids(tester.getState())).toEqual(["B", "b1", "A", "a1", "a2"]);
      expect(tester.getEffects()).toEqual([
        { type: "reorder-chapter", chapterId: "db-B", direction: "up" },
      ]);
    });

    it("a Chapter with no Clip Mockups still steps one Clip", () => {
      const tester = new ReducerTester(
        clipStateReducer,
        stateWith([clip("c1"), chapter("A"), clip("c2")])
      );

      tester.send({ type: "move-clip", clipId: id("A"), direction: "up" });

      expect(ids(tester.getState())).toEqual(["A", "c1", "c2"]);
    });

    it("a Clip Mockup does not move from the editor", () => {
      const tester = new ReducerTester(
        clipStateReducer,
        stateWith([clip("c1"), mockup("m1")])
      );

      tester.send({ type: "move-clip", clipId: id("m1"), direction: "up" });

      expect(ids(tester.getState())).toEqual(["c1", "m1"]);
      expect(tester.getEffects()).toEqual([]);
    });
  });

  describe("adding, as the server places it", () => {
    it("a new Clip at the end goes before the Clip Mockups that end the Video", () => {
      const tester = new ReducerTester(
        clipStateReducer,
        stateWith([clip("c1"), mockup("m1")])
      );

      tester.send(
        fromPartial({
          type: "new-optimistic-clip-detected",
          soundDetectionId: "sound-1",
        })
      );

      const items = tester.getState().items;
      expect(items.map((item) => item.type)).toEqual([
        "on-database",
        "optimistically-added",
        "clip-mockup",
      ]);
    });

    it("a new Clip after a Clip goes straight after it, before its Clip Mockups", () => {
      const tester = new ReducerTester(
        clipStateReducer,
        stateWith([clip("c1"), mockup("m1"), clip("c2")], {
          insertionPoint: { type: "after-clip", frontendClipId: id("c1") },
        })
      );

      tester.send(
        fromPartial({
          type: "new-optimistic-clip-detected",
          soundDetectionId: "sound-1",
        })
      );

      expect(tester.getState().items.map((item) => item.type)).toEqual([
        "on-database",
        "optimistically-added",
        "clip-mockup",
        "on-database",
      ]);
    });

    it("a Chapter added after a Clip goes past the Clip Mockups that follow it", () => {
      const tester = new ReducerTester(
        clipStateReducer,
        stateWith([chapter("A"), clip("c1"), mockup("m1"), clip("c2")])
      );

      tester.send({
        type: "add-chapter-at",
        name: "B",
        position: "after",
        itemId: id("c1"),
      });

      const state = tester.getState();
      expect(state.items.map((item) => item.type)).toEqual([
        "chapter-on-database",
        "on-database",
        "clip-mockup",
        "chapter-optimistically-added",
        "on-database",
      ]);
      expect(tester.getEffects()).toEqual([
        expect.objectContaining({
          type: "create-chapter-at",
          position: "after",
          targetItemId: "db-c1",
        }),
      ]);
    });

    it("a Chapter added at the insertion point goes past the Clip Mockups after it", () => {
      const tester = new ReducerTester(
        clipStateReducer,
        stateWith([chapter("A"), mockup("m1"), mockup("m2")], {
          insertionPoint: { type: "after-chapter", frontendChapterId: id("A") },
        })
      );

      tester.send({ type: "add-chapter", name: "B" });

      expect(tester.getState().items.map((item) => item.type)).toEqual([
        "chapter-on-database",
        "clip-mockup",
        "clip-mockup",
        "chapter-optimistically-added",
      ]);
    });

    it("no Chapter is added beside a Clip Mockup", () => {
      const tester = new ReducerTester(
        clipStateReducer,
        stateWith([clip("c1"), mockup("m1")])
      );

      tester.send({
        type: "add-chapter-at",
        name: "B",
        position: "after",
        itemId: id("m1"),
      });

      expect(ids(tester.getState())).toEqual(["c1", "m1"]);
      expect(tester.getEffects()).toEqual([]);
    });
  });
});
