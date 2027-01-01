import { describe, expect, it } from "vitest";
import { spotsInsideLessons } from "./goal-spots-in-lessons";

const goal = (goalId: string, x: number, y: number) => ({
  goalId,
  rect: { x, y, w: 200, h: 100 },
});

const inside = (
  p: { x: number; y: number },
  r: { x: number; y: number; w: number; h: number }
) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;

const centre = (at: { x: number; y: number }) => ({
  x: at.x + 100,
  y: at.y + 50,
});

describe("spotsInsideLessons", () => {
  it("puts each stray goal inside its Lesson's box, clear of the goals there", () => {
    const lesson = { lessonId: "l1", rect: { x: 0, y: 0, w: 600, h: 400 } };
    const result = spotsInsideLessons(
      {
        goals: [
          goal("home", 24, 72),
          goal("s1", 2000, 0),
          goal("s2", 2000, 500),
        ],
        lessons: [lesson],
      },
      new Map([["l1", ["s1", "s2"]]]),
      new Set()
    );

    const s1 = result.goals.get("s1");
    const s2 = result.goals.get("s2");
    if (!s1 || !s2) throw new Error("not placed");
    expect(inside(centre(s1), lesson.rect)).toBe(true);
    expect(inside(centre(s2), lesson.rect)).toBe(true);
    expect([s1, s2]).not.toContainEqual({ x: 24, y: 72 });
    expect(s1).not.toEqual(s2);
    expect(result.lessonHeights.size).toBe(0);
  });

  it("grows a full Lesson box just put on the canvas downward to make room", () => {
    const lesson = { lessonId: "l1", rect: { x: 0, y: 0, w: 260, h: 200 } };
    const result = spotsInsideLessons(
      {
        goals: [goal("home", 24, 72), goal("stray", 2000, 0)],
        lessons: [lesson],
      },
      new Map([["l1", ["stray"]]]),
      new Set(["l1"])
    );

    const at = result.goals.get("stray");
    const h = result.lessonHeights.get("l1");
    if (!at || h === undefined) throw new Error("not placed");
    expect(inside(centre(at), { ...lesson.rect, h })).toBe(true);
    expect(at.y).toBeGreaterThanOrEqual(172);
  });

  it("never grows a full Lesson box already on the canvas: the goal overlaps a goal inside it", () => {
    const lesson = { lessonId: "l1", rect: { x: 0, y: 0, w: 260, h: 200 } };
    const result = spotsInsideLessons(
      {
        goals: [goal("home", 24, 72), goal("stray", 2000, 0)],
        lessons: [lesson],
      },
      new Map([["l1", ["stray"]]]),
      new Set()
    );

    expect(result.lessonHeights.size).toBe(0);
    expect(result.goals.get("stray")).toEqual({ x: 24, y: 72 });
  });

  it("avoids a spot whose centre is inside another Lesson's box", () => {
    const own = { lessonId: "l1", rect: { x: 0, y: 0, w: 600, h: 400 } };
    const other = { lessonId: "l2", rect: { x: 0, y: 0, w: 300, h: 400 } };
    const result = spotsInsideLessons(
      { goals: [goal("stray", 2000, 0)], lessons: [own, other] },
      new Map([["l1", ["stray"]]]),
      new Set()
    );

    const at = result.goals.get("stray");
    if (!at) throw new Error("not placed");
    expect(inside(centre(at), own.rect)).toBe(true);
    expect(inside(centre(at), other.rect)).toBe(false);
  });

  it("doesn't grow a full box into another Lesson's box: the goal overlaps a goal instead", () => {
    const lesson = { lessonId: "l1", rect: { x: 0, y: 0, w: 260, h: 200 } };
    const below = { lessonId: "l2", rect: { x: 0, y: 220, w: 260, h: 200 } };
    const result = spotsInsideLessons(
      {
        goals: [goal("home", 24, 72), goal("stray", 2000, 0)],
        lessons: [lesson, below],
      },
      new Map([["l1", ["stray"]]]),
      new Set(["l1"])
    );

    const at = result.goals.get("stray");
    if (!at) throw new Error("not placed");
    expect(result.lessonHeights.size).toBe(0);
    expect(inside(centre(at), lesson.rect)).toBe(true);
  });
});
