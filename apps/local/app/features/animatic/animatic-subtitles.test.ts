import { describe, expect, it } from "vitest";
import {
  ANIMATIC_SUBTITLE_LENGTH_IN_CHARS,
  ANIMATIC_SUBTITLE_STYLE_RANGES,
  DEFAULT_ANIMATIC_SUBTITLE_STYLE,
  parseAnimaticSubtitleStyle,
  subtitleCuesForSegment,
} from "./animatic-subtitles";
import {
  ANIMATIC_FPS,
  segmentFrames,
  type AnimaticClipMockup,
  type AnimaticSegment,
} from "./animatic-timeline";

/**
 * The Animatic's subtitles are pure arithmetic over one segment: the phrases
 * the Shorts renderer would cut the line into, laid over its speech.
 */

const segmentFor = (line: string, durationSeconds: number): AnimaticSegment => {
  const mockup: AnimaticClipMockup = {
    id: "cm_1",
    line,
    position: 1,
    durationSeconds,
    chapterId: null,
    imageUrl: "/api/clip-mockups/cm_1/image",
    audioUrl: "/api/clip-mockups/cm_1/audio",
    imageMissing: false,
    audioMissing: false,
    speechStartSeconds: 0,
    voiceStatus: "ready",
    voiceError: null,
  };
  return { mockup, startFrame: 0, ...segmentFrames(durationSeconds) };
};

describe("subtitleCuesForSegment", () => {
  it("shows a short line whole, from the first frame to the end of the gap", () => {
    const segment = segmentFor("Hello there.", 2);

    expect(subtitleCuesForSegment(segment, "landscape")).toEqual([
      {
        fromFrame: 0,
        durationInFrames: segment.durationInFrames,
        text: "Hello there.",
      },
    ]);
  });

  it("never shows more than twice the Shorts renderer's limit at once, give or take a word", () => {
    const line =
      "Generics let you write a function once and have it work across many different types without losing safety, and that is the whole point of them.";
    const cues = subtitleCuesForSegment(segmentFor(line, 6), "landscape");

    expect(cues.length).toBe(
      Math.ceil(line.length / ANIMATIC_SUBTITLE_LENGTH_IN_CHARS)
    );
    expect(cues.map((c) => c.text).join(" ")).toBe(line);
  });

  it("shares the speech out evenly, back to back, and holds the last phrase through the gap", () => {
    const segment = segmentFor(
      "one two three four five six seven eight nine ten eleven twelve thirteen",
      3
    );
    const cues = subtitleCuesForSegment(segment, "landscape");

    expect(cues[0]!.fromFrame).toBe(0);
    for (let i = 1; i < cues.length; i++) {
      expect(cues[i]!.fromFrame).toBe(
        cues[i - 1]!.fromFrame + cues[i - 1]!.durationInFrames
      );
    }
    const last = cues.at(-1)!;
    expect(last.fromFrame + last.durationInFrames).toBe(
      segment.durationInFrames
    );
    expect(cues[1]!.fromFrame).toBe(
      Math.round((3 * ANIMATIC_FPS) / cues.length)
    );
  });

  it("treats newlines and runs of spaces as single spaces", () => {
    const cues = subtitleCuesForSegment(
      segmentFor("Line one.\n\nLine   two.", 2),
      "landscape"
    );

    expect(cues.map((c) => c.text)).toEqual(["Line one. Line two."]);
  });

  it("cuts a Short's line into more phrases, at the Short's own limit", () => {
    const line =
      "Generic constraints let you narrow a type parameter to only the shapes you mean";
    const short = subtitleCuesForSegment(segmentFor(line, 6), "short");
    const landscape = subtitleCuesForSegment(segmentFor(line, 6), "landscape");

    expect(short.length).toBeGreaterThan(landscape.length);
  });

  it("shows nothing for an empty line", () => {
    expect(subtitleCuesForSegment(segmentFor("  \n ", 2), "landscape")).toEqual(
      []
    );
  });
});

describe("parseAnimaticSubtitleStyle", () => {
  it("gives the default when nothing readable is stored", () => {
    expect(parseAnimaticSubtitleStyle("")).toEqual(
      DEFAULT_ANIMATIC_SUBTITLE_STYLE
    );
    expect(parseAnimaticSubtitleStyle("null")).toEqual(
      DEFAULT_ANIMATIC_SUBTITLE_STYLE
    );
  });

  it("gives back a stored style", () => {
    const style = { offsetY: -120, fontSize: 40, maxWidthCh: 80 };
    expect(parseAnimaticSubtitleStyle(JSON.stringify(style))).toEqual(style);
  });

  it("holds each setting inside its range, and keeps the others", () => {
    expect(
      parseAnimaticSubtitleStyle(
        JSON.stringify({ offsetY: 900, fontSize: "big", maxWidthCh: 5 })
      )
    ).toEqual({
      offsetY: ANIMATIC_SUBTITLE_STYLE_RANGES.offsetY.max,
      fontSize: DEFAULT_ANIMATIC_SUBTITLE_STYLE.fontSize,
      maxWidthCh: ANIMATIC_SUBTITLE_STYLE_RANGES.maxWidthCh.min,
    });
  });
});
