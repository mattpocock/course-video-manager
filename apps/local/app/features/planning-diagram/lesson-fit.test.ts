import { describe, expect, it } from "vitest";
import { lessonBoxFit } from "./lesson-fit";

const box = { x: 100, y: 100, w: 400, h: 300 };

describe("lessonBoxFit", () => {
  it("keeps a box that already holds its title and its Videos", () => {
    expect(lessonBoxFit(box, { heading: 70, videos: 60 })).toEqual({
      w: 400,
      h: 300,
    });
  });

  it("grows down to fit its title and Videos when they're taller than the box", () => {
    expect(lessonBoxFit(box, { heading: 120, videos: 300 })).toEqual({
      w: 400,
      h: 420,
    });
  });
});
