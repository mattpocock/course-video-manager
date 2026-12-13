import { fromPartial } from "@total-typescript/shoehorn";
import { describe, expect, it } from "vitest";
import { CLIP_MOCKUP_GAP_SECONDS } from "@/features/animatic/animatic-timeline";
import type {
  ChapterOnDatabase,
  Clip,
  ClipMockupOnTimeline,
  ClipOnDatabase,
  DatabaseId,
  FrontendId,
  TimelineItem,
} from "./clip-state-reducer";
import {
  getChapterPercentComplete,
  getItemPercentComplete,
  getScrubRange,
} from "./playback-progress";
import {
  getChapterForClip,
  getClipMockupAfterInsertionPoint,
  getClipMockupPositions,
  getClipComputedProps,
  getClips,
  getShownItemAbove,
  getClipTranscriptsBeforeInsertionPoint,
  getClipsToAggressivelyPreload,
  getCurrentClipMockup,
  getDatabaseClipBeforeInsertionPoint,
  getHasPlayableItems,
  getSelectedClipMockup,
  getSteerAnchors,
  getTimelineItems,
  getVisibleTimelineItems,
} from "./video-editor-selectors";
import { getChapterRunTime, getTotalDuration } from "./run-times";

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

  describe("playback progress", () => {
    const heldSeconds = 4;
    const held = (frontendId: string) => ({
      ...mockup(frontendId),
      durationSeconds: heldSeconds - CLIP_MOCKUP_GAP_SECONDS,
    });
    const folded = (
      items: TimelineItem[],
      currentClipId: string,
      currentTimeInClip: number
    ) =>
      getChapterPercentComplete({
        items,
        chapterId: id("A"),
        currentClipId: id(currentClipId),
        currentTimeInClip,
      });

    it("a Clip Mockup's row fills over the whole time its frame is held", () => {
      expect(getItemPercentComplete(held("m1"), 1)).toBeCloseTo(0.25, 2);
      expect(getItemPercentComplete(held("m1"), 9)).toBe(1);
    });

    it("a Clip Mockup with no voice yet fills over its estimate", () => {
      const unvoiced = { ...mockup("m1"), durationSeconds: null };
      const halfway = getItemPercentComplete(unvoiced, 0.5);
      expect(halfway).toBeGreaterThan(0);
      expect(halfway).toBeLessThan(1);
    });

    it("a folded Chapter of Clip Mockups fills across all of them", () => {
      const items = [chapter("A"), held("m1"), held("m2"), chapter("B")];
      expect(folded(items, "m1", 2)).toBeCloseTo(0.25, 2);
      expect(folded(items, "m2", 2)).toBeCloseTo(0.75, 2);
    });

    it("a folded Chapter counts its Clips and its Clip Mockups together", () => {
      const items = [chapter("A"), clip("c1", 4), held("m1"), clip("c2", 8)];
      expect(folded(items, "c2", 4)).toBeCloseTo(0.75, 2);
    });
  });

  describe("the scrub slider", () => {
    it("runs over a Clip's own span of its Footage", () => {
      const filmed = { ...clip("c1"), sourceStartTime: 10, sourceEndTime: 14 };
      expect(getScrubRange(filmed)).toEqual({ start: 10, end: 14 });
    });

    it("stops short of a Clip Mockup's last frame, which would end it", () => {
      const range = getScrubRange({ ...mockup("m1"), durationSeconds: 3 });
      const lastFrame = Math.round((3 + CLIP_MOCKUP_GAP_SECONDS) * 30) - 1;
      expect(range?.start).toBe(0);
      expect(Math.round((range?.end ?? 0) * 30)).toBe(lastFrame - 1);
    });

    it("is none with nothing playable on screen", () => {
      expect(getScrubRange(undefined)).toBeNull();
      expect(
        getScrubRange(
          fromPartial<Clip>({
            type: "optimistically-added",
            frontendId: id("take"),
          })
        )
      ).toBeNull();
    });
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

  describe("an insertion point after a Clip Mockup", () => {
    const items = [clip("c1"), mockup("m1"), mockup("m2"), clip("c2")];
    const afterM2 = {
      type: "after-clip-mockup",
      frontendClipMockupId: id("m2"),
    } as const;

    it("is where the Clip above the Clip Mockups left off", () => {
      expect(
        getDatabaseClipBeforeInsertionPoint(items, afterM2)?.frontendId
      ).toBe("c1");
      expect(getClipTranscriptsBeforeInsertionPoint(items, afterM2)).toEqual([
        "c1",
      ]);
    });

    it("anchors a Steer on that Clip, which the next Clip follows", () => {
      expect(getSteerAnchors(items, afterM2).insertionAnchor).toBe("c1");
      expect(
        getSteerAnchors([mockup("m1"), clip("c1")], {
          type: "after-clip-mockup",
          frontendClipMockupId: id("m1"),
        }).insertionAnchor
      ).toBeNull();
    });
  });

  it("draws a Take filmed after a Clip Mockup under that Clip Mockup, not a deleted one", () => {
    const all: TimelineItem[] = [
      clip("c1"),
      mockup("m1"),
      { ...mockup("gone"), shouldArchive: true },
      fromPartial<TimelineItem>({
        type: "optimistically-added",
        frontendId: id("take"),
      }),
      mockup("m2"),
    ];
    const shown = getTimelineItems(all);
    expect(getShownItemAbove(shown, all, id("take"))).toBe("m1");
    expect(getShownItemAbove(shown, all, id("m2"))).toBeNull();
  });

  describe("the Clip Mockup a Suggestion aims at", () => {
    const items: TimelineItem[] = [
      mockup("m0"),
      clip("c1"),
      { ...mockup("gone"), shouldArchive: true },
      chapter("A"),
      mockup("m1"),
      mockup("m2"),
      clip("c2"),
      mockup("m3"),
      mockup("m4"),
    ];
    const aimAt = (
      point: Parameters<typeof getClipMockupAfterInsertionPoint>[1],
      timelineItems = items
    ) => getClipMockupAfterInsertionPoint(timelineItems, point)?.frontendId;

    it("is the first one after the insertion point", () => {
      expect(aimAt({ type: "start" })).toBe("m0");
      expect(aimAt({ type: "after-clip", frontendClipId: id("c1") })).toBe(
        "m1"
      );
      expect(aimAt({ type: "after-chapter", frontendChapterId: id("A") })).toBe(
        "m1"
      );
      expect(
        aimAt({
          type: "after-clip-mockup",
          frontendClipMockupId: id("m1"),
        })
      ).toBe("m2");
    });

    it("at the end, is the first of the Clip Mockups that end the Video", () => {
      expect(aimAt({ type: "end" })).toBe("m3");
    });

    it("is none when no Clip Mockup follows", () => {
      expect(
        aimAt({ type: "after-clip-mockup", frontendClipMockupId: id("m4") })
      ).toBeUndefined();
      expect(aimAt({ type: "end" }, [mockup("m1"), clip("c1")])).toBe(
        undefined
      );
    });
  });
});

describe("run times over Clips and Clip Mockups", () => {
  const unvoiced: ClipMockupOnTimeline = {
    ...mockup("m2"),
    voiceStatus: "pending",
    durationSeconds: null,
    line: "word ".repeat(50).trim(),
  };

  it("plans an all-Mockup Video: each voice and the gap after it", () => {
    const items = [mockup("m1"), mockup("m3")];

    expect(getTotalDuration(items)).toBeCloseTo(6.13, 1);
  });

  it("times a line with no voice yet by its words", () => {
    expect(getTotalDuration([unvoiced])).toBeGreaterThan(10);
  });

  it("starts each item where the ones above it end", () => {
    const props = getClipComputedProps([
      chapter("ch"),
      mockup("m1"),
      clip("c1", 60),
      mockup("m3"),
    ]);

    expect(props.get(id("m1"))?.timecode).toBe("0:00");
    expect(props.get(id("c1"))?.timecode).toBe("0:03");
    expect(props.get(id("m3"))?.timecode).toBe("1:03");
  });

  it("compares a Clip with the next Clip, across a Clip Mockup", () => {
    const props = getClipComputedProps([
      { ...clip("c1"), text: "hello world" },
      mockup("m1"),
      { ...clip("c2"), text: "hello world" },
    ]);

    expect(props.get(id("c1"))?.nextLevenshtein).toBe(100);
  });

  it("adds up a Chapter's own items, up to the next Chapter", () => {
    const items = [
      clip("c0", 100),
      chapter("one"),
      clip("c1", 10),
      mockup("m1"),
      chapter("two"),
      chapter("three"),
      clip("c2", 7),
    ];

    expect(getChapterRunTime(items, id("one"))).toBeCloseTo(13.07, 1);
    expect(getChapterRunTime(items, id("two"))).toBe(0);
    expect(getChapterRunTime(items, id("three"))).toBe(7);
  });
});
