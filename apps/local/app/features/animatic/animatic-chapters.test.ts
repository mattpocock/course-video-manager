import { describe, expect, it } from "vitest";
import {
  buildAnimaticChapterLayout,
  type AnimaticChapter,
} from "./animatic-chapters";
import {
  ANIMATIC_FPS,
  buildAnimaticTimeline,
  UNVOICED_HOLD_SECONDS,
  type AnimaticClipMockup,
} from "./animatic-timeline";

/**
 * Which rows fall under which Chapter, and what the Chapter says about them.
 * Rows in, groups out, tested straight: no jsdom, no Remotion, no player.
 */

const mockup = (
  position: number,
  chapterId: string | null,
  durationSeconds: number | null = 3
): AnimaticClipMockup => ({
  id: `cm_${position}`,
  line: `Line ${position}.`,
  position,
  durationSeconds,
  chapterId,
  imageUrl: `/api/clip-mockups/cm_${position}/image`,
  audioUrl: `/api/clip-mockups/cm_${position}/audio`,
  imageMissing: false,
  audioMissing: false,
  speechStartSeconds: 0,
  voiceStatus: "ready",
  voiceError: null,
});

const chapter = (id: string, name: string): AnimaticChapter => ({
  id,
  name,
  order: id,
});

/** The layout of a Video, built the way the page builds it. */
const layoutOf = (
  mockups: readonly AnimaticClipMockup[],
  chapters: readonly AnimaticChapter[]
) =>
  buildAnimaticChapterLayout({
    segments: buildAnimaticTimeline(mockups).segments,
    chapters,
  });

const positionsOf = (
  rows: readonly { segment: { mockup: { position: number } } }[]
) => rows.map((row) => row.segment.mockup.position);
describe("a Video with no Chapters", () => {
  it("is one plain list", () => {
    const layout = layoutOf([mockup(1, null), mockup(2, null)], []);

    expect(layout.sections).toEqual([]);
    expect(positionsOf(layout.leadingRows)).toEqual([1, 2]);
  });
});

describe("a Clip Mockup with no Chapter", () => {
  it("stays a plain row above the Chapters, with no heading invented over it", () => {
    const layout = layoutOf(
      [mockup(1, null), mockup(2, "cmc_1"), mockup(3, "cmc_1")],
      [chapter("cmc_1", "The setup")]
    );

    expect(positionsOf(layout.leadingRows)).toEqual([1]);
    expect(positionsOf(layout.sections[0]?.rows ?? [])).toEqual([2, 3]);
  });

  it("does not shift the indexes of the rows inside a Chapter", () => {
    const layout = layoutOf(
      [mockup(1, null), mockup(2, "cmc_1")],
      [chapter("cmc_1", "The setup")]
    );

    expect(layout.sections[0]?.rows.map((row) => row.index)).toEqual([1]);
  });
});

describe("a Chapter's rolled-up line", () => {
  it("counts the Clip Mockups inside it, and no others", () => {
    const layout = layoutOf(
      [mockup(1, "cmc_1"), mockup(2, "cmc_1"), mockup(3, "cmc_2")],
      [chapter("cmc_1", "The setup"), chapter("cmc_2", "The payoff")]
    );

    expect(layout.sections.map((section) => section.mockupCount)).toEqual([
      2, 1,
    ]);
    expect(layout.sections.map((section) => section.chapter.name)).toEqual([
      "The setup",
      "The payoff",
    ]);
  });

  it("runs for as long as its own rows do, in the frames the player plays", () => {
    const mockups = [mockup(1, "cmc_1", 4), mockup(2, "cmc_1", 6)];
    const segments = buildAnimaticTimeline(mockups).segments;
    const layout = buildAnimaticChapterLayout({
      segments,
      chapters: [chapter("cmc_1", "The setup")],
    });

    const frames = segments.reduce((sum, s) => sum + s.durationInFrames, 0);
    expect(layout.sections[0]?.runTimeSeconds).toBe(frames / ANIMATIC_FPS);
  });

  it("holds an unvoiced Clip Mockup for its floor, not for nothing", () => {
    const layout = layoutOf(
      [mockup(1, "cmc_1", null)],
      [chapter("cmc_1", "The setup")]
    );

    expect(layout.sections[0]?.mockupCount).toBe(1);
    expect(layout.sections[0]?.runTimeSeconds).toBeGreaterThanOrEqual(
      UNVOICED_HOLD_SECONDS
    );
  });

  it("seeks to its first Clip Mockup's own first frame", () => {
    const mockups = [mockup(1, "cmc_1", 4), mockup(2, "cmc_2", 6)];
    const segments = buildAnimaticTimeline(mockups).segments;
    const layout = buildAnimaticChapterLayout({
      segments,
      chapters: [chapter("cmc_1", "The setup"), chapter("cmc_2", "The payoff")],
    });

    expect(layout.sections.map((section) => section.seekFrame)).toEqual(
      segments.map((segment) => segment.startFrame)
    );
    expect(layout.sections[1]?.seekIndex).toBe(1);
  });
});

describe("an empty Chapter", () => {
  it("reads as zero and offers nowhere to seek to", () => {
    const layout = layoutOf(
      [mockup(1, "cmc_1"), mockup(2, "cmc_1")],
      [chapter("cmc_1", "The setup"), chapter("cmc_2", "The payoff")]
    );

    expect(layout.sections[1]).toMatchObject({
      rows: [],
      mockupCount: 0,
      runTimeSeconds: 0,
      seekFrame: null,
      seekIndex: null,
    });
  });
});

describe("the whole sidebar", () => {
  it("shows every Clip Mockup exactly once, Chapter by Chapter, in the Chapters' order", () => {
    const mockups = [
      mockup(1, null),
      mockup(2, "cmc_2"),
      mockup(3, "cmc_2"),
      mockup(4, "cmc_1"),
    ];
    const layout = layoutOf(mockups, [
      chapter("cmc_2", "The setup"),
      chapter("cmc_1", "The payoff"),
      chapter("cmc_3", "The outro"),
    ]);

    expect(layout.sections.map((section) => section.chapter.name)).toEqual([
      "The setup",
      "The payoff",
      "The outro",
    ]);
    const shown = [
      ...positionsOf(layout.leadingRows),
      ...layout.sections.flatMap((section) => positionsOf(section.rows)),
    ];
    expect(shown).toEqual([1, 2, 3, 4]);
  });
});
