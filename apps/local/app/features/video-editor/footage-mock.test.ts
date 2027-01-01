import { describe, expect, it } from "vitest";
import {
  footageMockCueAt,
  footageMockCues,
  footageMockSeconds,
  footageMockSeekSeconds,
} from "./footage-mock";

const word = (start: number, text: string, end = start + 0.3) => ({
  start,
  end,
  text,
});

describe("footageMockCues", () => {
  it("times each phrase from its stored words, holding it until the next one", () => {
    const cues = footageMockCues({
      text: "ignored when there are words",
      durationSeconds: 10,
      format: "short",
      words: [
        word(1, "The"),
        word(1.5, "first"),
        word(2, "phrase"),
        word(2.5, "runs"),
        word(3, "until"),
        word(3.5, "it"),
        word(4, "cannot"),
        word(6, "fit"),
        word(7, "more"),
      ],
    });

    expect(cues).toEqual([
      { fromSeconds: 1, toSeconds: 4, text: "The first phrase runs until it" },
      { fromSeconds: 4, toSeconds: 10, text: "cannot fit more" },
    ]);
  });

  it("shows nothing before the first stored word is spoken", () => {
    const cues = footageMockCues({
      text: "Hello there",
      durationSeconds: 4,
      format: "landscape",
      words: [word(1.2, "Hello"), word(1.6, "there")],
    });

    expect(footageMockCueAt(cues, 0.5)).toBeNull();
    expect(footageMockCueAt(cues, 1.2)).toBe("Hello there");
    expect(footageMockCueAt(cues, 3.9)).toBe("Hello there");
  });

  it("drops words past the Clip's end, and starts none before its start", () => {
    const cues = footageMockCues({
      text: "",
      durationSeconds: 2,
      format: "landscape",
      words: [word(-0.2, "early"), word(1, "kept"), word(2.4, "trimmed")],
    });

    expect(cues).toEqual([
      { fromSeconds: 0, toSeconds: 2, text: "early kept" },
    ]);
  });

  it("spreads the Clip's text over its whole duration when it has no stored words", () => {
    const cues = footageMockCues({
      text: "one two three four five six seven eight nine ten eleven twelve",
      durationSeconds: 8,
      format: "short",
      words: [],
    });

    expect(cues.map((cue) => cue.text).join(" ")).toBe(
      "one two three four five six seven eight nine ten eleven twelve"
    );
    expect(cues[0]?.fromSeconds).toBe(0);
    expect(cues.at(-1)?.toSeconds).toBe(8);
    expect(footageMockCueAt(cues, 0)).toBe(cues[0]?.text);
    expect(footageMockCueAt(cues, 7.99)).toBe(cues.at(-1)?.text);
  });

  it("shows a short text as one phrase for the whole Clip", () => {
    expect(
      footageMockCues({
        text: "  Just   this\n",
        durationSeconds: 3,
        format: "landscape",
        words: [],
      })
    ).toEqual([{ fromSeconds: 0, toSeconds: 3, text: "Just this" }]);
  });

  it("has no phrase for a Clip with no text and no words", () => {
    expect(
      footageMockCues({
        text: " ",
        durationSeconds: 3,
        format: "landscape",
        words: [],
      })
    ).toEqual([]);
  });
});

describe("footageMockSeconds", () => {
  it("is the Clip's span", () => {
    expect(footageMockSeconds({ sourceStartTime: 2.5, sourceEndTime: 9 })).toBe(
      6.5
    );
  });

  it("is never negative", () => {
    expect(footageMockSeconds({ sourceStartTime: 5, sourceEndTime: 4 })).toBe(
      0
    );
  });
});

describe("footageMockSeekSeconds", () => {
  it("turns the scrub bar's source time into seconds into the mock", () => {
    const clip = { sourceStartTime: 10, sourceEndTime: 14 };
    expect(footageMockSeekSeconds(clip, 11.5)).toBe(1.5);
    expect(footageMockSeekSeconds(clip, 3)).toBe(0);
    expect(footageMockSeekSeconds(clip, 99)).toBe(4);
  });
});
