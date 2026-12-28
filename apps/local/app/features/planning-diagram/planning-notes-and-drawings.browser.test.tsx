import { describe, expect, it } from "vitest";
import {
  createShapeId,
  getArrowBindings,
  getArrowTerminalsInArrowSpace,
  type TLArrowShape,
  type TLShapeId,
} from "tldraw";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
} from "@/packages/planning-diagram/store";
import {
  createDiagramLayoutStore,
  type SavedLayoutRow,
} from "@/packages/planning-diagram/diagram-layout-store";
import type { PlanningDocument } from "@/packages/planning-diagram/document-store";
import { boxShapeId } from "./box-layout";
import { goalBoxes, lessonBoxes, readCanvasFacts } from "./canvas-facts";
import {
  boxOf,
  editor,
  mountPlanningCanvas,
  nextFrame,
  nextId,
  openDiagramOn,
} from "./planning-canvas-harness";
import { readCanvasDocument } from "./planning-persistence";

mountPlanningCanvas();

const draft: PlanningSeed = {
  sections: [
    { id: "section-1", lineageId: "section-lineage", title: "Synthetic One" },
  ],
  lessons: [
    {
      id: "lesson-1",
      lineageId: "lesson-lineage",
      sectionId: "section-1",
      title: "Synthetic Lesson",
    },
  ],
  goals: [
    {
      id: "a",
      lineageId: "goal-a-lineage",
      lessonId: "lesson-1",
      sectionId: "section-1",
      title: "Read a synthetic annotation",
      priority: 2,
    },
    {
      id: "b",
      lineageId: "goal-b-lineage",
      lessonId: "lesson-1",
      sectionId: "section-1",
      title: "Write a synthetic generic",
      priority: 2,
    },
  ],
  dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
};

const withoutGoalA: PlanningSeed = {
  ...draft,
  goals: draft.goals.filter((goal) => goal.id !== "a"),
  dependencies: [],
};

const saved: SavedLayoutRow[] = [
  { kind: "lesson", lineageId: "lesson-lineage", x: 0, y: 0, w: 560, h: 400 },
  { kind: "goal", lineageId: "goal-a-lineage", x: 40, y: 60, w: 260, h: 112 },
  { kind: "goal", lineageId: "goal-b-lineage", x: 40, y: 220, w: 260, h: 112 },
];

const NOTE = createShapeId("note-1");
const RECT = createShapeId("rect-1");
const LOOSE = createShapeId("loose-1");
const POINTING = createShapeId("pointing-1");
const GOAL_A = boxShapeId("goal", "goal-a-lineage");

async function open(seed: PlanningSeed, document?: PlanningDocument) {
  const diagramLayout = createDiagramLayoutStore({
    saved,
    database: { write: () => Promise.resolve() },
    onFailed: (error) => {
      throw error;
    },
    delayMs: 0,
  });
  await openDiagramOn(createInMemoryPlanningStore(seed, { newId: nextId }), {
    diagramLayout,
    ...(document ? { document } : {}),
  });
}

function drawSomething() {
  editor.run(() => {
    editor.createShapes([
      { id: NOTE, type: "note", x: 900, y: 40 },
      {
        id: RECT,
        type: "geo",
        x: 900,
        y: 300,
        props: { geo: "rectangle", w: 200, h: 120 },
      },
      {
        id: LOOSE,
        type: "arrow",
        x: 1200,
        y: 40,
        props: { start: { x: 0, y: 0 }, end: { x: 160, y: 80 } },
      },
      {
        id: POINTING,
        type: "arrow",
        x: 900,
        y: 600,
        props: { start: { x: 0, y: 0 }, end: { x: -500, y: -400 } },
      },
    ]);
    editor.createBinding({
      type: "arrow",
      fromId: POINTING,
      toId: GOAL_A,
      props: {
        terminal: "end",
        normalizedAnchor: { x: 0.5, y: 0.5 },
        isExact: false,
        isPrecise: false,
      },
    });
  });
}

const recordTypes = (document: PlanningDocument) =>
  Object.values(document.store).flatMap((record) =>
    isObject(record) && record["typeName"] === "shape" ? [record["type"]] : []
  );

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const arrow = (id: TLShapeId) => {
  const shape = editor.getShape<TLArrowShape>(id);
  if (!shape) throw new Error(`no arrow ${id}`);
  return shape;
};

const pointingEnd = () => {
  const shape = arrow(POINTING);
  const { end } = getArrowTerminalsInArrowSpace(
    editor,
    shape,
    getArrowBindings(editor, shape)
  );
  const onPage = editor.getShapePageTransform(shape).applyToPoint(end);
  return { x: Math.round(onPage.x), y: Math.round(onPage.y) };
};

describe("the notes and drawings", () => {
  it("are all the saved document keeps: no goal or Lesson box, no dependency arrow", async () => {
    await open(draft);
    drawSomething();
    await nextFrame();

    const document = readCanvasDocument(editor);

    expect(recordTypes(document)).not.toContain("cvm-learning-goal");
    expect(recordTypes(document)).not.toContain("cvm-lesson");
    expect(Object.keys(document.store)).toEqual(
      expect.arrayContaining([NOTE, RECT, LOOSE, POINTING])
    );
    const arrows = recordTypes(document).filter((type) => type === "arrow");
    expect(arrows).toHaveLength(2);
  });

  it("survive a reload, and the boxes and dependency arrows draw again from the Diagram Layout and dependencies", async () => {
    await open(draft);
    drawSomething();
    await nextFrame();
    const document = readCanvasDocument(editor);

    await open(draft, document);

    expect(editor.getShape(NOTE)).toMatchObject({ x: 900, y: 40 });
    expect(editor.getShape(RECT)).toMatchObject({ x: 900, y: 300 });
    expect(arrow(LOOSE).props).toMatchObject({
      start: { x: 0, y: 0 },
      end: { x: 160, y: 80 },
    });
    expect(lessonBoxes(editor)).toHaveLength(1);
    expect(goalBoxes(editor)).toHaveLength(2);
    expect(editor.getShapePageBounds(boxOf("a").id)).toMatchObject({
      x: 40,
      y: 60,
    });
    expect(readCanvasFacts(editor).arrows).toEqual([
      expect.objectContaining({ prerequisiteId: "a", dependentId: "b" }),
    ]);
    expect(getArrowBindings(editor, arrow(POINTING)).end?.toId).toBe(GOAL_A);
  });

  it("keep a free arrow whose box isn't drawn, unbound at its last end point, and bind it again when the box comes back", async () => {
    await open(draft);
    drawSomething();
    await nextFrame();
    const before = pointingEnd();
    const document = readCanvasDocument(editor);

    await open(withoutGoalA, document);

    expect(editor.getShape(GOAL_A)).toBeUndefined();
    expect(getArrowBindings(editor, arrow(POINTING)).end).toBeUndefined();
    expect(pointingEnd()).toEqual(before);

    const saved = readCanvasDocument(editor);
    await open(draft, saved);

    expect(getArrowBindings(editor, arrow(POINTING)).end?.toId).toBe(GOAL_A);
  });
});
