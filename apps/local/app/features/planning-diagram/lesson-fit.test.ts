import { describe, expect, it } from "vitest";
import { LESSON_GOAL_MARGIN, lessonBoxFit } from "./lesson-fit";

const box = { x: 100, y: 100, w: 400, h: 300 };

describe("lessonBoxFit", () => {
  it("keeps a box that already holds its title, its Videos and its goals", () => {
    expect(
      lessonBoxFit(box, {
        heading: 70,
        videos: 60,
        goals: [{ x: 150, y: 180, w: 200, h: 60 }],
      })
    ).toEqual({ w: 400, h: 300 });
  });

  it("grows down to fit its title and Videos when they're taller than the box", () => {
    expect(lessonBoxFit(box, { heading: 120, videos: 300, goals: [] })).toEqual(
      { w: 400, h: 420 }
    );
  });

  it("grows down so its Videos sit below every goal it holds", () => {
    expect(
      lessonBoxFit(box, {
        heading: 70,
        videos: 100,
        goals: [{ x: 150, y: 250, w: 200, h: 60 }],
      })
    ).toEqual({ w: 400, h: 210 + LESSON_GOAL_MARGIN + 100 });
  });

  it("grows right to take in a goal whose centre is inside but whose edge sticks out", () => {
    expect(
      lessonBoxFit(box, {
        heading: 70,
        videos: 40,
        goals: [{ x: 400, y: 150, w: 200, h: 60 }],
      })
    ).toEqual({ w: 500 + LESSON_GOAL_MARGIN, h: 300 });
  });

  it("never shrinks, and leaves out a goal whose centre is outside", () => {
    expect(
      lessonBoxFit(box, {
        heading: 70,
        videos: 40,
        goals: [{ x: 600, y: 600, w: 200, h: 60 }],
      })
    ).toEqual({ w: 400, h: 300 });
  });
});
