import { describe, expect, it } from "vitest";
import {
  NO_ANIMATIC_NEIGHBOURS,
  animaticNeighbours,
  readAnimaticStartIntent,
  resolveCourseStep,
  type AnimaticNeighbours,
} from "./animatic-course-walk";

const neighbours: AnimaticNeighbours = {
  previousVideoId: "prev",
  nextVideoId: "next",
  sectionStartVideoId: null,
  previousSectionVideoId: "prev-section",
  nextSectionVideoId: "next-section",
};

const press = (
  level: "clip-mockup" | "section",
  delta: -1 | 1,
  at: { index: number; secondsIn: number },
  around: AnimaticNeighbours = neighbours
) => resolveCourseStep({ level, delta, ...at, count: 3, neighbours: around });

describe("LEFT and RIGHT", () => {
  it("step between items, keeping play state", () => {
    expect(press("clip-mockup", 1, { index: 1, secondsIn: 4 })).toEqual({
      type: "item",
      index: 2,
      playback: "keep",
    });
    expect(press("clip-mockup", -1, { index: 1, secondsIn: 4 })).toEqual({
      type: "item",
      index: 0,
      playback: "keep",
    });
  });

  it("RIGHT off the last item opens the next Video from the top", () => {
    expect(press("clip-mockup", 1, { index: 2, secondsIn: 7 })).toEqual({
      type: "open",
      videoId: "next",
      start: "first",
    });
  });

  it("LEFT in the first second goes to the previous Video's end, and restarts after it", () => {
    expect(press("clip-mockup", -1, { index: 0, secondsIn: 0.9 })).toEqual({
      type: "open",
      videoId: "prev",
      start: "last",
    });
    expect(press("clip-mockup", -1, { index: 0, secondsIn: 1 })).toEqual({
      type: "item",
      index: 0,
      playback: "keep",
    });
  });

  it("hold at either end of the Course", () => {
    const end = { index: 2, secondsIn: 7 };
    const start = { index: 0, secondsIn: 0 };
    expect(press("clip-mockup", 1, end, NO_ANIMATIC_NEIGHBOURS)).toBeNull();
    expect(press("clip-mockup", -1, start, NO_ANIMATIC_NEIGHBOURS)).toBeNull();
  });
});

describe("CTRL+LEFT and CTRL+RIGHT", () => {
  it("CTRL+RIGHT opens the next Section's first Animatic", () => {
    expect(press("section", 1, { index: 1, secondsIn: 4 })).toEqual({
      type: "open",
      videoId: "next-section",
      start: "first",
    });
  });

  it("CTRL+LEFT goes back to the Section's start, and only from there to the previous Section", () => {
    const later = { ...neighbours, sectionStartVideoId: "start" };
    expect(press("section", -1, { index: 0, secondsIn: 0 }, later)).toEqual({
      type: "open",
      videoId: "start",
      start: "first",
    });
    expect(press("section", -1, { index: 1, secondsIn: 4 })).toEqual({
      type: "item",
      index: 0,
      playback: "play",
    });
    expect(press("section", -1, { index: 0, secondsIn: 0 })).toEqual({
      type: "open",
      videoId: "prev-section",
      start: "first",
    });
  });
});

describe("animaticNeighbours", () => {
  // Section A: a1 (mockups), a2 (none), a3 (mockups).
  // Section B: nothing to watch. Section C: c1 (none), c2 (mockups).
  const sections = [
    { videoIds: ["a1", "a2", "a3"] },
    { videoIds: ["b1"] },
    { videoIds: ["c1", "c2"] },
  ];
  const withClipMockups = new Set(["a1", "a3", "c2"]);
  const around = (currentVideoId: string) =>
    animaticNeighbours({ sections, withClipMockups, currentVideoId });

  it("steps over Videos and Sections with no Clip Mockups", () => {
    expect(around("a3")).toEqual({
      previousVideoId: "a1",
      nextVideoId: "c2",
      sectionStartVideoId: "a1",
      previousSectionVideoId: null,
      nextSectionVideoId: "c2",
    });
    expect(around("c2")).toEqual({
      previousVideoId: "a3",
      nextVideoId: null,
      sectionStartVideoId: null,
      previousSectionVideoId: "a1",
      nextSectionVideoId: null,
    });
  });

  it("gives a Video outside the Course no neighbours", () => {
    expect(around("standalone")).toEqual(NO_ANIMATIC_NEIGHBOURS);
  });
});

describe("readAnimaticStartIntent", () => {
  it("reads only a well-formed intent", () => {
    expect(readAnimaticStartIntent({ animaticStart: "last" })).toBe("last");
    expect(readAnimaticStartIntent({ animaticStart: "middle" })).toBeNull();
    expect(readAnimaticStartIntent(null)).toBeNull();
  });
});
