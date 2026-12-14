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
import {
  countClipsToClear,
  getSessionPanels,
  getTimelineItems,
} from "./video-editor-selectors";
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
  audioUrl: null,
  speechStartSeconds: 0,
  imageMissing: false,
});

const stateWith = (items: TimelineItem[]): clipStateReducer.State => ({
  clipIdsWithTranscriptWords: new Set(),
  items,
  insertionPoint: { type: "end" },
  insertionOrder: 0,
  error: null,
  sessions: [],
  clipTranscriptionJobs: {},
  jobEventCursor: 0,
  micOffsetRefusal: null,
});

const testerWith = (items: TimelineItem[]) =>
  new ReducerTester(clipStateReducer, stateWith(items));

const ids = (items: readonly TimelineItem[]) =>
  items.map((item) => String(item.frontendId));

const onTimeline = (state: clipStateReducer.State) =>
  ids(getTimelineItems(state.items));

describe("deleting a Clip Mockup in the editor", () => {
  it("takes it off the timeline and archives it", () => {
    const tester = testerWith([clip("c1"), mockup("m1"), mockup("m2")]);

    tester.send({ type: "clips-deleted", clipIds: [id("m1")] });

    expect(onTimeline(tester.getState())).toEqual(["c1", "m2"]);
    expect(tester.getEffects()).toEqual([
      { type: "archive-clip-mockups", clipMockupIds: ["db-m1"] },
    ]);
  });

  it("archives Clips and Clip Mockups selected together", () => {
    const tester = testerWith([clip("c1"), mockup("m1")]);

    tester.send({ type: "clips-deleted", clipIds: [id("c1"), id("m1")] });

    expect(onTimeline(tester.getState())).toEqual([]);
    expect(tester.getEffects()).toEqual([
      { type: "archive-clips", clipIds: ["db-c1"] },
      { type: "archive-clip-mockups", clipMockupIds: ["db-m1"] },
    ]);
  });

  it("lists it in the Deleted panel, ready to restore or clear", () => {
    const tester = testerWith([clip("c1"), mockup("m1")]);

    tester.send({ type: "clips-deleted", clipIds: [id("m1")] });

    const panels = getSessionPanels(tester.getState().items, []);
    expect(
      panels.map((panel) => [
        panel.label,
        ids(panel.archivedClips),
        ids(panel.archivedClipMockups),
      ])
    ).toEqual([["Deleted clips", [], ["m1"]]]);
    expect(countClipsToClear(panels)).toBe(1);
  });

  it("puts it back, and takes the editor down, when the delete fails", () => {
    const tester = testerWith([mockup("camera"), mockup("code")]);
    tester.send({ type: "clips-deleted", clipIds: [id("camera")] });

    tester.send({
      type: "clip-mockups-write-failed",
      effectType: "archive-clip-mockups",
      clipMockupIds: ["db-camera"],
      message: "Clip Mockup db-camera is this Short's Camera moment",
      refused: false,
    });

    expect(onTimeline(tester.getState())).toEqual(["camera", "code"]);
    expect(tester.getState().error).toMatchObject({
      message: "Clip Mockup db-camera is this Short's Camera moment",
      effectType: "archive-clip-mockups",
    });
  });
});

describe("a write the server refuses by a domain rule", () => {
  it("puts a refused delete back and says why, keeping the editor open", () => {
    const tester = testerWith([mockup("camera"), mockup("code")]);
    tester.send({ type: "clips-deleted", clipIds: [id("camera")] });

    tester.send({
      type: "clip-mockups-write-failed",
      effectType: "archive-clip-mockups",
      clipMockupIds: ["db-camera"],
      message: "Clip Mockup db-camera is this Short's Camera moment",
      refused: true,
    });

    expect(onTimeline(tester.getState())).toEqual(["camera", "code"]);
    expect(tester.getState().error).toBeNull();
    expect(tester.getState().refusal).toMatchObject({
      message: "Clip Mockup db-camera is this Short's Camera moment",
    });
  });

  it("steps a refused move back to where it was", () => {
    const tester = testerWith([mockup("camera"), clip("c1"), mockup("code")]);
    tester.send({ type: "move-clip", clipId: id("code"), direction: "up" });
    expect(ids(tester.getState().items)).toEqual(["camera", "code", "c1"]);

    tester.send({
      type: "clip-mockup-move-failed",
      clipMockupId: "db-code",
      direction: "up",
      message: "would put a Code moment before this Short's Camera moment",
      refused: true,
    });

    expect(ids(tester.getState().items)).toEqual(["camera", "c1", "code"]);
    expect(tester.getState().error).toBeNull();
    expect(tester.getState().refusal).toMatchObject({
      message: "would put a Code moment before this Short's Camera moment",
    });
  });

  it("still takes the editor down for a failure that is not a refusal", () => {
    const tester = testerWith([clip("c1"), mockup("m1")]);
    tester.send({ type: "move-clip", clipId: id("m1"), direction: "up" });

    tester.send({
      type: "clip-mockup-move-failed",
      clipMockupId: "db-m1",
      direction: "up",
      message: "ClipService request failed: 500",
      refused: false,
    });

    expect(tester.getState().error).toMatchObject({
      message: "ClipService request failed: 500",
      effectType: "reorder-clip-mockup",
    });
    expect(tester.getState().refusal).toBeUndefined();
  });
});

describe("undoing a Clip Mockup delete", () => {
  it("puts it back where it was and un-archives it", () => {
    const tester = testerWith([clip("c1"), mockup("m1"), mockup("m2")]);
    tester.send({ type: "clips-deleted", clipIds: [id("m1")] });

    tester.send({ type: "restore-clip", clipId: id("m1") });

    expect(onTimeline(tester.getState())).toEqual(["c1", "m1", "m2"]);
    expect(getSessionPanels(tester.getState().items, [])).toEqual([]);
    expect(tester.getEffects().at(-1)).toEqual({
      type: "unarchive-clip-mockups",
      clipMockupIds: ["db-m1"],
    });
  });

  it("archives it again when the server does not restore it", () => {
    const tester = testerWith([clip("c1"), mockup("m1")]);
    tester.send({ type: "clips-deleted", clipIds: [id("m1")] });
    tester.send({ type: "restore-clip", clipId: id("m1") });

    tester.send({
      type: "clip-mockups-write-failed",
      effectType: "unarchive-clip-mockups",
      clipMockupIds: ["db-m1"],
      message: "Failed to restore",
      refused: false,
    });

    expect(onTimeline(tester.getState())).toEqual(["c1"]);
    expect(tester.getState().error).toMatchObject({
      message: "Failed to restore",
      effectType: "unarchive-clip-mockups",
    });
  });

  it("Clear all forgets it", () => {
    const tester = testerWith([clip("c1"), mockup("m1")]);
    tester.send({ type: "clips-deleted", clipIds: [id("m1")] });

    tester.send({ type: "permanently-remove-all-archived" });

    expect(ids(tester.getState().items)).toEqual(["c1"]);
  });
});

describe("moving a Clip Mockup in the editor", () => {
  it("steps up past a Clip", () => {
    const tester = testerWith([clip("c1"), mockup("m1")]);

    tester.send({ type: "move-clip", clipId: id("m1"), direction: "up" });

    expect(ids(tester.getState().items)).toEqual(["m1", "c1"]);
    expect(tester.getEffects()).toEqual([
      { type: "reorder-clip-mockup", clipMockupId: "db-m1", direction: "up" },
    ]);
  });

  it("steps down past a Chapter, into it", () => {
    const tester = testerWith([mockup("m1"), chapter("A"), clip("c1")]);

    tester.send({ type: "move-clip", clipId: id("m1"), direction: "down" });

    expect(ids(tester.getState().items)).toEqual(["A", "m1", "c1"]);
  });

  it("steps past another Clip Mockup", () => {
    const tester = testerWith([mockup("m1"), mockup("m2")]);

    tester.send({ type: "move-clip", clipId: id("m2"), direction: "up" });

    expect(ids(tester.getState().items)).toEqual(["m2", "m1"]);
  });

  it("steps over a deleted item, as the server does", () => {
    const tester = testerWith([clip("c1"), mockup("gone"), mockup("m1")]);
    tester.send({ type: "clips-deleted", clipIds: [id("gone")] });

    tester.send({ type: "move-clip", clipId: id("m1"), direction: "up" });

    expect(onTimeline(tester.getState())).toEqual(["m1", "c1"]);
  });

  it("stays put, and writes nothing, at either end", () => {
    const tester = testerWith([mockup("m1"), clip("c1"), mockup("m2")]);

    tester.send({ type: "move-clip", clipId: id("m1"), direction: "up" });
    tester.send({ type: "move-clip", clipId: id("m2"), direction: "down" });

    expect(ids(tester.getState().items)).toEqual(["m1", "c1", "m2"]);
    expect(tester.getEffects()).toEqual([]);
  });
});
