import { describe, expect, it } from "vitest";
import { lessonBoxHolding, spotsInsideLessons } from "./goal-spots-in-lessons";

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
      new Map([["l1", ["s1", "s2"]]])
    );

    const s1 = result.goals.get("s1");
    const s2 = result.goals.get("s2");
    if (!s1 || !s2) throw new Error("not placed");
    expect(inside(centre(s1), lesson.rect)).toBe(true);
    expect(inside(centre(s2), lesson.rect)).toBe(true);
    expect([s1, s2]).not.toContainEqual({ x: 24, y: 72 });
    expect(s1).not.toEqual(s2);
  });

  it("never grows a full Lesson box: the goal overlaps a goal inside it", () => {
    const lesson = { lessonId: "l1", rect: { x: 0, y: 0, w: 260, h: 200 } };
    const result = spotsInsideLessons(
      {
        goals: [goal("home", 24, 72), goal("stray", 2000, 0)],
        lessons: [lesson],
      },
      new Map([["l1", ["stray"]]])
    );

    expect(result.goals.get("stray")).toEqual({ x: 24, y: 72 });
  });

  it("avoids a spot whose centre is inside another Lesson's box", () => {
    const own = { lessonId: "l1", rect: { x: 0, y: 0, w: 600, h: 400 } };
    const other = { lessonId: "l2", rect: { x: 0, y: 0, w: 300, h: 400 } };
    const result = spotsInsideLessons(
      { goals: [goal("stray", 2000, 0)], lessons: [own, other] },
      new Map([["l1", ["stray"]]])
    );

    const at = result.goals.get("stray");
    if (!at) throw new Error("not placed");
    expect(inside(centre(at), own.rect)).toBe(true);
    expect(inside(centre(at), other.rect)).toBe(false);
  });
});

describe("lessonBoxHolding", () => {
  const min = { w: 560, h: 320 };
  const collide = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    a.x < b.x + 200 && b.x < a.x + 200 && a.y < b.y + 100 && b.y < a.y + 100;

  it("is the smallest size when it has no goals to hold", () => {
    expect(lessonBoxHolding([], min, 0)).toEqual(min);
  });

  it("leaves room below its goals for its Videos", () => {
    const goals = [{ w: 200, h: 100 }];
    expect(lessonBoxHolding(goals, min, 300).h).toBe(72 + 100 + 24 + 300);
  });

  it("is big enough that every goal of its Lesson gets a spot clear of the others", () => {
    const goals = ["g1", "g2", "g3", "g4", "g5"].map((id, i) =>
      goal(id, 2000, i * 200)
    );
    const size = lessonBoxHolding(
      goals.map((g) => g.rect),
      min,
      0
    );
    const lesson = { lessonId: "l1", rect: { x: 0, y: 0, ...size } };
    const result = spotsInsideLessons(
      { goals, lessons: [lesson] },
      new Map([["l1", goals.map((g) => g.goalId)]])
    );

    const spots = goals.map((g) => result.goals.get(g.goalId));
    for (const [i, spot] of spots.entries()) {
      if (!spot) throw new Error("not placed");
      expect(inside(centre(spot), lesson.rect)).toBe(true);
      for (const other of spots.slice(i + 1)) {
        if (other) expect(collide(spot, other)).toBe(false);
      }
    }
  });
});
