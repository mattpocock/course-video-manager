import { describe, expect, it } from "vitest";
import { FINAL_VIDEO_PADDING } from "@/features/video-editor/constants";
import {
  ANIMATIC_FPS,
  segmentFrames,
} from "@/features/animatic/animatic-timeline";
import { wholeExportFrameSeconds } from "@/packages/clip-source";
import { obsClipRow } from "@/test-utils/source-clip-rows";
import { paddedClipDurationsInSeconds } from "./export-duration-check";
import {
  exportClipMockupBlocker,
  planExportTimeline,
  type ExportTimelineClipMockup,
} from "./export-timeline-plan";

const clip = (order: string, seconds: number) => ({
  ...obsClipRow(seconds),
  order,
});

const mockup = (
  order: string,
  overrides: Partial<ExportTimelineClipMockup> = {}
): ExportTimelineClipMockup => ({
  order,
  line: "A planned line",
  durationSeconds: 2,
  voiceStatus: "ready",
  imagePath: `${order}.png`,
  audioPath: `${order}.wav`,
  ...overrides,
});

const holdOf = (speechSeconds: number) =>
  segmentFrames(speechSeconds).durationInFrames / ANIMATIC_FPS;

const summary = (plan: ReturnType<typeof planExportTimeline>) =>
  plan.items.map((item) =>
    item.kind === "clip"
      ? { clip: item.clip.order, seconds: item.duration.duration }
      : { mockup: item.clipMockup.order, seconds: item.duration.duration }
  );

describe("planExportTimeline", () => {
  it("plans a Video with no Clip Mockups exactly as the Clips-only export did", () => {
    const clips = [clip("a0", 3.3), clip("a2", 4.05)];

    const plan = planExportTimeline(clips, []);

    expect(plan.items.map((item) => item.duration)).toEqual(
      paddedClipDurationsInSeconds(clips)
    );
    expect(plan.clipDurations).toEqual(paddedClipDurationsInSeconds(clips));
    expect(plan.hasClipMockups).toBe(false);
  });

  it("interleaves Clips and Clip Mockup holds in timeline order", () => {
    const plan = planExportTimeline(
      [clip("a0", 3), clip("a3", 4)],
      [
        mockup("a1", { durationSeconds: 1.5 }),
        mockup("a2", { durationSeconds: 2.25 }),
        mockup("a4", { durationSeconds: 1 }),
      ]
    );

    expect(summary(plan)).toEqual([
      { clip: "a0", seconds: 3 },
      { mockup: "a1", seconds: holdOf(1.5) },
      { mockup: "a2", seconds: holdOf(2.25) },
      { clip: "a3", seconds: 4 },
      { mockup: "a4", seconds: holdOf(1) },
    ]);
    expect(plan.hasClipMockups).toBe(true);
  });

  it("numbers each Clip Mockup by its place among the Clip Mockups", () => {
    const plan = planExportTimeline(
      [clip("a1", 3)],
      [mockup("a0"), mockup("a2")]
    );

    expect(
      plan.items.flatMap((item) =>
        item.kind === "clipMockup" ? [item.position] : []
      )
    ).toEqual([1, 2]);
  });

  it("pads the last Clip when the Video ends on it, rounded to whole frames", () => {
    const plan = planExportTimeline(
      [clip("a1", 3.01)],
      [mockup("a0", { durationSeconds: 1 })]
    );

    expect(plan.clipDurations).toEqual([
      {
        duration: wholeExportFrameSeconds(3.01 + FINAL_VIDEO_PADDING),
        pauseType: "none",
      },
    ]);
  });

  it("does not pad a Clip a Clip Mockup follows: the Mockup's gap ends the Video", () => {
    const plan = planExportTimeline(
      [clip("a0", 3)],
      [mockup("a1", { durationSeconds: 1 })]
    );

    expect(plan.clipDurations).toEqual([{ duration: 3, pauseType: "none" }]);
  });

  it("plans a Video of Clip Mockups alone", () => {
    const plan = planExportTimeline(
      [],
      [mockup("a0", { durationSeconds: 1 }), mockup("a1")]
    );

    expect(summary(plan)).toEqual([
      { mockup: "a0", seconds: holdOf(1) },
      { mockup: "a1", seconds: holdOf(2) },
    ]);
    expect(plan.expectedDurationInSeconds).toBeCloseTo(holdOf(1) + holdOf(2));
  });

  it("expects the whole timeline end to end", () => {
    const plan = planExportTimeline(
      [clip("a0", 3), clip("a2", 4)],
      [mockup("a1", { durationSeconds: 1 })]
    );

    expect(plan.expectedDurationInSeconds).toBeCloseTo(
      3 + holdOf(1) + wholeExportFrameSeconds(4 + FINAL_VIDEO_PADDING)
    );
  });
});

describe("exportClipMockupBlocker", () => {
  it("lets a Video with no Clip Mockups export", () => {
    expect(exportClipMockupBlocker([])).toBeNull();
  });

  it("lets a Video whose Clip Mockups are all voiced export", () => {
    expect(exportClipMockupBlocker([mockup("a0"), mockup("a1")])).toBeNull();
  });

  it("names an unvoiced Clip Mockup by its number", () => {
    expect(
      exportClipMockupBlocker([
        mockup("a0"),
        mockup("a1", {
          voiceStatus: "pending",
          durationSeconds: null,
          audioPath: null,
        }),
      ])
    ).toBe("Clip Mockup 2: no voice yet");
  });

  it("names a Clip Mockup whose voice failed", () => {
    expect(
      exportClipMockupBlocker([
        mockup("a0", { voiceStatus: "failed", durationSeconds: null }),
      ])
    ).toBe("Clip Mockup 1: voice failed");
  });
});
