import { describe, expect, it } from "vitest";
import { planningGeometryFromDocument } from "./document-geometry";

const shape = (
  id: string,
  type: string,
  at: { x: number; y: number; parentId?: string },
  props: Record<string, unknown>
) => ({
  [id]: {
    typeName: "shape",
    id,
    type,
    x: at.x,
    y: at.y,
    rotation: 0,
    parentId: at.parentId ?? "page:page",
    props,
  },
});

const doc = (...shapes: Record<string, unknown>[]) => ({
  store: shapes.reduce<Record<string, unknown>>(
    (store, record) => ({ ...store, ...record }),
    { "page:page": { typeName: "page", id: "page:page", name: "Page 1" } }
  ),
  schema: { schemaVersion: 2, sequences: {} },
});

describe("planningGeometryFromDocument", () => {
  it("reads goal centres and Lesson rectangles from the stored document", () => {
    const geometry = planningGeometryFromDocument(
      doc(
        shape(
          "shape:g",
          "cvm-learning-goal",
          { x: 100, y: 50 },
          { goalId: "goal-1", w: 260, h: 112 }
        ),
        shape(
          "shape:l",
          "cvm-lesson",
          { x: 0, y: 0 },
          { lessonId: "lesson-1", w: 560, h: 320 }
        ),
        shape("shape:a", "arrow", { x: 0, y: 0 }, {})
      )
    );

    expect(geometry).toEqual({
      goals: [{ goalId: "goal-1", center: { x: 230, y: 106 } }],
      lessons: [{ lessonId: "lesson-1", box: { x: 0, y: 0, w: 560, h: 320 } }],
    });
  });

  it("places a box inside a group or frame by its parent's position", () => {
    const geometry = planningGeometryFromDocument(
      doc(
        shape("shape:group", "group", { x: 1000, y: 2000 }, {}),
        shape(
          "shape:g",
          "cvm-learning-goal",
          { x: 10, y: 20, parentId: "shape:group" },
          { goalId: "goal-1", w: 100, h: 50 }
        )
      )
    );

    expect(geometry.goals).toEqual([
      { goalId: "goal-1", center: { x: 1060, y: 2045 } },
    ]);
  });

  it("gives no geometry for a missing or malformed document", () => {
    const empty = { goals: [], lessons: [] };
    expect(planningGeometryFromDocument(null)).toEqual(empty);
    expect(planningGeometryFromDocument({ nope: true })).toEqual(empty);
    expect(
      planningGeometryFromDocument(
        doc(
          shape(
            "shape:g",
            "cvm-learning-goal",
            { x: 0, y: 0 },
            { goalId: "goal-1" }
          )
        )
      )
    ).toEqual(empty);
  });
});
