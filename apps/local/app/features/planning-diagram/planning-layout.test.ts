import { describe, expect, it } from "vitest";
import {
  columnLayout,
  layeredLayout,
  lessonInterior,
  lessonSpots,
} from "./planning-layout";

const goal = (id: string, sectionId = "s1") => ({
  id,
  lessonId: `${sectionId}-lesson`,
  sectionId,
  title: id,
  priority: 2,
});

describe("layeredLayout", () => {
  it("puts each goal one column right of its furthest prerequisite", () => {
    const positions = layeredLayout(
      [goal("a"), goal("b"), goal("c"), goal("d")],
      [
        { prerequisiteId: "a", dependentId: "b" },
        { prerequisiteId: "b", dependentId: "c" },
        { prerequisiteId: "a", dependentId: "c" },
      ],
      { columnGap: 100, rowGap: 10, boxWidth: 200, boxHeight: 50 }
    );

    expect(positions.get("a")).toEqual({ x: 0, y: 0 });
    expect(positions.get("d")).toEqual({ x: 0, y: 60 });
    expect(positions.get("b")).toEqual({ x: 300, y: 0 });
    expect(positions.get("c")).toEqual({ x: 600, y: 0 });
  });

  it("stacks each goal below the actual height of the one above", () => {
    const heights: Record<string, number> = { a: 120 };
    const positions = layeredLayout(
      [goal("a"), goal("b"), goal("c")],
      [],
      { columnGap: 100, rowGap: 10, boxWidth: 200, boxHeight: 50 },
      (goalId) => heights[goalId]
    );

    expect(positions.get("a")).toEqual({ x: 0, y: 0 });
    expect(positions.get("b")).toEqual({ x: 0, y: 130 });
    expect(positions.get("c")).toEqual({ x: 0, y: 190 });
  });
});

describe("columnLayout", () => {
  it("stacks goals in one column from the origin", () => {
    expect(
      columnLayout(["a", "b"], { x: 5, y: 7 }, { rowGap: 10, boxHeight: 50 })
    ).toEqual(
      new Map([
        ["a", { x: 5, y: 7 }],
        ["b", { x: 5, y: 67 }],
      ])
    );
  });

  it("stacks each goal below the actual height of the one above", () => {
    expect(
      columnLayout(
        ["a", "b"],
        { x: 5, y: 7 },
        { rowGap: 10, boxHeight: 50 },
        (goalId) => (goalId === "a" ? 90 : undefined)
      )
    ).toEqual(
      new Map([
        ["a", { x: 5, y: 7 }],
        ["b", { x: 5, y: 107 }],
      ])
    );
  });
});

describe("lessonSpots", () => {
  const options = {
    size: () => ({ w: 400, h: 200 }),
    gap: 40,
    freeSpace: { x: 2000, y: 0 },
  };
  const lesson = (id: string, sectionId: string) => ({ id, sectionId });

  it("puts a Lesson just under its Section's placed goals", () => {
    const spots = lessonSpots([lesson("l1", "s1")], {
      ...options,
      sectionGoals: (sectionId) =>
        sectionId === "s1" ? { x: 100, y: 50, w: 600, h: 300 } : null,
      occupied: [{ x: 100, y: 50, w: 600, h: 300 }],
    });

    expect(spots.get("l1")).toEqual({ x: 100, y: 390 });
  });

  it("lines up a Section's Lessons side by side, never overlapping", () => {
    const spots = lessonSpots([lesson("l1", "s1"), lesson("l2", "s1")], {
      ...options,
      sectionGoals: () => ({ x: 0, y: 0, w: 300, h: 100 }),
      occupied: [],
    });

    expect(spots.get("l1")).toEqual({ x: 0, y: 140 });
    expect(spots.get("l2")).toEqual({ x: 440, y: 140 });
  });

  it("puts a Lesson whose Section has no placed goals in free space", () => {
    const spots = lessonSpots([lesson("l1", "s2")], {
      ...options,
      sectionGoals: () => null,
      occupied: [],
    });

    expect(spots.get("l1")).toEqual({ x: 2000, y: 0 });
  });

  it("steps past anything already on the canvas", () => {
    const spots = lessonSpots([lesson("l1", "s2")], {
      ...options,
      sectionGoals: () => null,
      occupied: [{ x: 2100, y: 100, w: 260, h: 112 }],
    });

    expect(spots.get("l1")).toEqual({ x: 2400, y: 0 });
  });
});

describe("lessonInterior", () => {
  const spacing = {
    boxWidth: 200,
    boxHeight: 50,
    gap: 10,
    padding: 20,
    header: 60,
    columns: 2,
    minSize: { w: 300, h: 150 },
  };

  it("lays a Lesson's goals in rows of two under its title, and sizes the box to hold them", () => {
    const { positions, size } = lessonInterior(
      ["a", "b", "c"],
      { x: 100, y: 1000 },
      spacing
    );

    expect(positions.get("a")).toEqual({ x: 120, y: 1060 });
    expect(positions.get("b")).toEqual({ x: 330, y: 1060 });
    expect(positions.get("c")).toEqual({ x: 120, y: 1120 });
    expect(size).toEqual({ w: 450, h: 190 });
  });

  it("makes each row as tall as its tallest goal", () => {
    const heights: Record<string, number> = { a: 50, b: 90, c: 50 };
    const { positions, size } = lessonInterior(
      ["a", "b", "c"],
      { x: 0, y: 0 },
      spacing,
      (goalId) => heights[goalId]
    );

    expect(positions.get("c")).toEqual({ x: 20, y: 160 });
    expect(size.h).toBe(230);
  });

  it("keeps a Lesson with no goals at its usual size", () => {
    expect(lessonInterior([], { x: 0, y: 0 }, spacing).size).toEqual({
      w: 300,
      h: 150,
    });
  });
});
