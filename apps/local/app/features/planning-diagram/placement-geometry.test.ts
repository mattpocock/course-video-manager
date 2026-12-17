import { describe, expect, it } from "vitest";
import { toDate } from "@/packages/clock";
import { planningGeometryFromPlacements } from "./placement-geometry";

const at = toDate(0);

describe("planningGeometryFromPlacements", () => {
  it("draws a goal of a Lesson with a box relative to that box, any other goal on the page, and skips Lineages the Draft lacks", () => {
    const geometry = planningGeometryFromPlacements(
      [
        {
          kind: "lesson",
          lineageId: "L",
          x: 100,
          y: 200,
          w: 560,
          h: 320,
          updatedAt: at,
        },
        {
          kind: "goal",
          lineageId: "G1",
          x: 20,
          y: 30,
          w: 260,
          h: 112,
          updatedAt: at,
        },
        {
          kind: "goal",
          lineageId: "G2",
          x: 900,
          y: 50,
          w: 260,
          h: 112,
          updatedAt: at,
        },
        {
          kind: "goal",
          lineageId: "elsewhere",
          x: 0,
          y: 0,
          w: 260,
          h: 112,
          updatedAt: at,
        },
        { kind: "section", lineageId: "S", colour: "pink", updatedAt: at },
      ],
      {
        lessons: [{ id: "l", lineageId: "L" }],
        goals: [
          { id: "g1", lineageId: "G1", lessonId: "l" },
          { id: "g2", lineageId: "G2", lessonId: null },
          { id: "g3", lineageId: "G3", lessonId: "l" },
        ],
      }
    );

    expect(geometry).toEqual({
      lessons: [{ lessonId: "l", box: { x: 100, y: 200, w: 560, h: 320 } }],
      goals: [
        { goalId: "g1", center: { x: 250, y: 286 } },
        { goalId: "g2", center: { x: 1030, y: 106 } },
      ],
    });
  });
});
