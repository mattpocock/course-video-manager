import { describe, expect, it } from "vitest";
import { columnLayout, layeredLayout } from "./planning-layout";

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
