import { describe, expect, it } from "vitest";
import {
  ANIMATIC_FPS,
  CLIP_MOCKUP_GAP_SECONDS,
  UNVOICED_HOLD_SECONDS,
  clipMockupSpeechSeconds,
  segmentFrames,
  segmentIndexAtFrame,
  type AnimaticClipMockup,
  type AnimaticSegment,
} from "./animatic-timeline";
import { animaticExportBlocker } from "./animatic-export";
import { AUTO_EDITED_END_PADDING_SECONDS } from "@/silence-detection-constants";
import { estimateSpokenSeconds } from "@cvm/core/features/clip-mockups/estimate-spoken-seconds";

/**
 * The clock the whole player runs on: the run times the editor prints and the
 * frames the player plays are all these numbers. It is pure arithmetic over rows, so it is tested straight —
 * no Remotion, no jsdom.
 */

const mockup = (
  position: number,
  durationSeconds: number | null,
  overrides: Partial<AnimaticClipMockup> = {}
): AnimaticClipMockup => ({
  id: `cm_${position}`,
  line: `Line ${position}.`,
  position,
  durationSeconds,
  chapterId: null,
  imageUrl: `/api/clip-mockups/cm_${position}/image`,
  audioUrl: `/api/clip-mockups/cm_${position}/audio`,
  imageMissing: false,
  audioMissing: false,
  speechStartSeconds: 0,
  voiceStatus: "ready",
  voiceError: null,
  ...overrides,
});

const GAP_FRAMES = Math.round(CLIP_MOCKUP_GAP_SECONDS * ANIMATIC_FPS);

describe("the Animatic's gap", () => {
  it("is the same padding the Clip cutter leaves at the end of a Clip", () => {
    expect(CLIP_MOCKUP_GAP_SECONDS).toBe(AUTO_EDITED_END_PADDING_SECONDS);
  });
});

describe("segmentFrames", () => {
  it("holds a Clip Mockup for its own line, then the gap", () => {
    expect(segmentFrames(2)).toEqual({
      speechInFrames: Math.round(2 * ANIMATIC_FPS),
      durationInFrames: Math.round(2 * ANIMATIC_FPS) + GAP_FRAMES,
    });
  });

  it("never gives a segment zero frames", () => {
    expect(segmentFrames(0).speechInFrames).toBe(1);
  });
});

describe("clipMockupSpeechSeconds", () => {
  it("is the measured speech once the voice is ready", () => {
    expect(clipMockupSpeechSeconds(mockup(1, 1.37))).toBe(1.37);
  });

  it("holds a Clip Mockup whose voice is pending for the CLI's word-count guess", () => {
    const line = "One two three four five six seven eight.";
    expect(
      clipMockupSpeechSeconds(mockup(1, null, { line, voiceStatus: "pending" }))
    ).toBe(estimateSpokenSeconds(line));
  });

  it("holds an unvoiced Clip Mockup with no words instead of flashing it past", () => {
    expect(
      clipMockupSpeechSeconds(
        mockup(1, null, { line: " ", voiceStatus: "failed" })
      )
    ).toBe(UNVOICED_HOLD_SECONDS);
  });
});

describe("segmentIndexAtFrame", () => {
  const segments: AnimaticSegment[] = [1, 2, 3].map((position, i) => {
    const frames = segmentFrames(2);
    return {
      mockup: mockup(position, 2),
      startFrame: i * frames.durationInFrames,
      ...frames,
    };
  });

  it("reports the segment the playhead sits in", () => {
    expect(segmentIndexAtFrame(segments, 0)).toBe(0);
    expect(segmentIndexAtFrame(segments, segments[1]!.startFrame)).toBe(1);
    expect(segmentIndexAtFrame(segments, segments[2]!.startFrame + 5)).toBe(2);
  });

  it("counts the gap after a Clip Mockup as still being on it", () => {
    const lastFrameOfFirst = segments[1]!.startFrame - 1;
    expect(segmentIndexAtFrame(segments, lastFrameOfFirst)).toBe(0);
  });

  it("is -1 only for an empty timeline", () => {
    expect(segmentIndexAtFrame([], 0)).toBe(-1);
  });
});

describe("animaticExportBlocker", () => {
  it("offers Export once every frame is on disk and every line voiced", () => {
    expect(animaticExportBlocker([mockup(1, 2), mockup(2, 3)])).toBeNull();
  });

  it("names, by position, every Clip Mockup that would bake a guess into the file", () => {
    expect(
      animaticExportBlocker([
        mockup(1, null, { voiceStatus: "pending" }),
        mockup(2, 2, { imageMissing: true }),
        mockup(3, null, { voiceStatus: "failed" }),
        mockup(4, 2, { audioMissing: true }),
      ])
    ).toBe(
      "Clip Mockups 1 and 4: no voice yet; Clip Mockup 3: voice failed; Clip Mockup 2: frame missing"
    );
    expect(animaticExportBlocker([])).toBe("This Animatic has no Clip Mockups");
  });
});
