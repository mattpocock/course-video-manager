import { describe, expect, it } from "vitest";
import { clampIntoLessonBox } from "./goal-containment";

const goal = { w: 260, h: 112 };
const lesson = { w: 560, h: 320 };

describe("clampIntoLessonBox", () => {
  it("keeps a spot that already fits", () => {
    expect(clampIntoLessonBox({ x: 40, y: 80 }, goal, lesson)).toEqual({
      x: 40,
      y: 80,
    });
  });

  it("pulls a spot past the right or bottom edge back in, the least it takes", () => {
    expect(clampIntoLessonBox({ x: 500, y: 900 }, goal, lesson)).toEqual({
      x: 300,
      y: 208,
    });
  });

  it("pulls a spot above or left of the box back in", () => {
    expect(clampIntoLessonBox({ x: -80, y: -10 }, goal, lesson)).toEqual({
      x: 0,
      y: 0,
    });
  });

  it("puts a goal too big for the box at its top-left corner", () => {
    expect(
      clampIntoLessonBox({ x: 50, y: 50 }, { w: 600, h: 400 }, lesson)
    ).toEqual({ x: 0, y: 0 });
  });
});
