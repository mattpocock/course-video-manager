import { fromPartial } from "@total-typescript/shoehorn";
import { describe, expect, it } from "vitest";
import type {
  ChapterOnDatabase,
  ClipMockupOnTimeline,
  ClipOnDatabase,
  DatabaseId,
  FrontendId,
  TimelineItem,
} from "./clip-state-reducer";
import {
  getChapterForClip,
  getChapterPercentComplete,
  getClipMockupPositions,
  getClips,
  getClipsToAggressivelyPreload,
  getCurrentClipMockup,
  getHasPlayableItems,
  getSelectedClipMockup,
  getSteerAnchors,
  getTimelineItems,
  getVisibleTimelineItems,
} from "./video-editor-selectors";

const brand = <T extends string>(s: string): T => s as T;
const id = (s: string) => brand<FrontendId>(s);

const clip = (frontendId: string, seconds = 5): ClipOnDatabase =>
  fromPartial({
    type: "on-database",
    frontendId: id(frontendId),
    databaseId: brand<DatabaseId>(`db-${frontendId}`),
    sourceStartTime: 0,
    sourceEndTime: seconds,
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

const frontendIds = (items: readonly TimelineItem[]) =>
  items.map((item) => String(item.frontendId));

describe("Clip Mockups in the editor's selectors", () => {
  const timeline: TimelineItem[] = [
    mockup("m0"),
    chapter("A"),
    clip("c1"),
    mockup("m1"),
    chapter("B"),
    mockup("m2"),
    clip("c2"),
  ];

  it("keeps Clip Mockups on the timeline, in the shared order", () => {
    expect(frontendIds(getTimelineItems(timeline))).toEqual([
      "m0",
      "A",
      "c1",
      "m1",
      "B",
      "m2",
      "c2",
    ]);
  });

  it("never counts a Clip Mockup as a Clip", () => {
    expect(frontendIds(getClips(timeline))).toEqual(["c1", "c2"]);
  });

  it("numbers each Clip Mockup across the whole Video, as `--at` does", () => {
    expect(getClipMockupPositions(timeline)).toEqual(
      new Map([
        [id("m0"), 1],
        [id("m1"), 2],
        [id("m2"), 3],
      ])
    );
  });

  it("puts a Clip Mockup under the Chapter above it", () => {
    expect(getChapterForClip(timeline, id("m1"))?.frontendId).toBe("A");
    expect(getChapterForClip(timeline, id("m2"))?.frontendId).toBe("B");
    expect(getChapterForClip(timeline, id("m0"))).toBeUndefined();
  });

  describe("Chapter collapse", () => {
    it("folds a Chapter's Clip Mockups away with its Clips", () => {
      expect(
        frontendIds(getVisibleTimelineItems(timeline, { A: true }))
      ).toEqual(["m0", "A", "B", "m2", "c2"]);
    });

    it("leaves Clip Mockups above the first Chapter showing", () => {
      expect(
        frontendIds(getVisibleTimelineItems(timeline, { A: true, B: true }))
      ).toEqual(["m0", "A", "B"]);
    });

    it("shows everything when nothing is folded", () => {
      expect(frontendIds(getVisibleTimelineItems(timeline, {}))).toEqual(
        frontendIds(timeline)
      );
    });
  });

  it("a folded Chapter's bar counts only its Clips' time", () => {
    expect(
      getChapterPercentComplete({
        items: [chapter("A"), clip("c1", 4), mockup("m1"), clip("c2", 4)],
        chapterId: id("A"),
        currentClipId: id("c2"),
        currentTimeInClip: 2,
      })
    ).toBe(0.75);
  });

  describe("the selected Clip Mockup", () => {
    it("is the most recently selected item, when that is a Clip Mockup", () => {
      expect(
        getSelectedClipMockup(timeline, new Set([id("c1"), id("m1")]))
          ?.frontendId
      ).toBe("m1");
    });

    it("is none when the most recently selected item is a Clip", () => {
      expect(
        getSelectedClipMockup(timeline, new Set([id("m1"), id("c1")]))
      ).toBeUndefined();
    });
  });

  it("the Clip Mockup playing is the current one, with its number", () => {
    expect(getCurrentClipMockup(timeline, id("m1"))).toMatchObject({
      mockup: { frontendId: "m1" },
      position: 2,
    });
    expect(getCurrentClipMockup(timeline, id("c1"))).toBeUndefined();
    expect(getCurrentClipMockup(timeline, undefined)).toBeUndefined();
  });

  it("while a Clip Mockup plays, the Clip after it is the one readied to play next", () => {
    expect(
      getClipsToAggressivelyPreload(id("m1"), timeline, new Set())
    ).toEqual([id("m1"), id("c2")]);
  });

  it("a Video of Clip Mockups alone still has something to play", () => {
    expect(getHasPlayableItems([chapter("A"), mockup("m1")])).toBe(true);
    expect(getHasPlayableItems([chapter("A")])).toBe(false);
  });

  it("a Steer never anchors on a Clip Mockup", () => {
    const { previousItems } = getSteerAnchors(
      [clip("c1"), mockup("m1"), clip("c2")],
      { type: "end" }
    );
    expect(previousItems).toEqual({ c1: null, c2: "c1" });
  });
});
