import { describe, expect, it } from "vitest";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
} from "@/packages/planning-diagram/store";
import {
  createPlacementStore,
  type PlacementStore,
  type PlacementWrite,
  type SavedPlacement,
} from "@/packages/planning-diagram/placement-store";
import type { PlanningDocument } from "@/packages/planning-diagram/document-store";
import { goalBoxes, lessonBoxes } from "./canvas-facts";
import { readCanvasDocument } from "./planning-persistence";
import {
  boxOf,
  centreOf,
  editor,
  mountPlanningCanvas,
  nextFrame,
  nextId,
  openDiagramOn,
  pointer,
  runtime,
} from "./planning-canvas-harness";

mountPlanningCanvas();

const draft: PlanningSeed = {
  sections: [
    {
      id: "section-1",
      lineageId: "section-lineage",
      title: "Synthetic Section",
    },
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
  dependencies: [],
};

const initial: SavedPlacement[] = [
  { kind: "lesson", lineageId: "lesson-lineage", x: 0, y: 0, w: 560, h: 400 },
  { kind: "goal", lineageId: "goal-a-lineage", x: 40, y: 60, w: 260, h: 112 },
  { kind: "goal", lineageId: "goal-b-lineage", x: 40, y: 200, w: 260, h: 112 },
];

function fakePlacementRoutes(
  saved: readonly SavedPlacement[],
  seed: PlanningSeed = draft
) {
  const lineages = new Map<string, string>([
    ...seed.lessons.map((l): [string, string] => [l.id, l.lineageId ?? l.id]),
    ...seed.goals.map((g): [string, string] => [g.id, g.lineageId ?? g.id]),
  ]);
  let rows = [...saved];
  const writes: PlacementWrite[] = [];
  const key = (p: { kind: string; lineageId: string }) =>
    `${p.kind}:${p.lineageId}`;
  const save = (placement: SavedPlacement) => {
    rows = [...rows.filter((p) => key(p) !== key(placement)), placement];
  };
  return {
    writes,
    rows: () => rows,
    save,
    database: {
      write(write: PlacementWrite) {
        writes.push(write);
        if (write.type === "place") {
          const lineageId = lineages.get(write.id) ?? write.id;
          save({ kind: write.kind, lineageId, ...write.spot });
        }
        return Promise.resolve();
      },
    },
  };
}

type Routes = ReturnType<typeof fakePlacementRoutes>;

async function open(
  routes: Routes,
  seed: PlanningSeed = draft,
  document?: PlanningDocument
) {
  const placements = createPlacementStore({
    saved: routes.rows(),
    database: routes.database,
    onFailed: (error) => {
      throw error;
    },
    delayMs: 0,
  });
  await openDiagramOn(createInMemoryPlanningStore(seed, { newId: nextId }), {
    placements,
    document,
  });
  return placements;
}

async function drag(goalId: string, by: { x: number; y: number }) {
  const from = centreOf(boxOf(goalId).id);
  editor.setCurrentTool("select");
  editor.selectNone();
  editor.centerOnPoint(from);
  pointer("pointer_down", from);
  pointer("pointer_move", { x: from.x + by.x / 2, y: from.y + by.y / 2 });
  pointer("pointer_move", { x: from.x + by.x, y: from.y + by.y });
  pointer("pointer_up", { x: from.x + by.x, y: from.y + by.y });
  await nextFrame();
}

async function saved(placements: PlacementStore) {
  placements.flush();
  await placements.settled();
}

describe("Placements on the Planning Diagram", () => {
  it("draws each box at its Placement, keyed by Lineage", async () => {
    await open(fakePlacementRoutes(initial));

    expect(boxOf("a")).toMatchObject({ x: 40, y: 60 });
    expect(boxOf("b")).toMatchObject({ x: 40, y: 200 });
    expect(lessonBoxes(editor).map((box) => box.props.lessonId)).toEqual([
      "lesson-1",
    ]);
  });

  it("moving a box saves that box's Placement alone, and it survives a reload", async () => {
    const routes = fakePlacementRoutes(initial);
    const placements = await open(routes);

    await drag("a", { x: 200, y: 120 });
    await saved(placements);

    expect(routes.writes).toEqual([
      {
        type: "place",
        kind: "goal",
        id: "a",
        spot: { x: 240, y: 180, w: 260, h: 112 },
      },
    ]);

    await open(routes);
    expect(boxOf("a")).toMatchObject({ x: 240, y: 180 });
    expect(boxOf("b")).toMatchObject({ x: 40, y: 200 });
  });

  it("a bent arrow between two goals keeps its bend through a reload", async () => {
    const routes = fakePlacementRoutes(initial);
    const withDependency: PlanningSeed = {
      ...draft,
      dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
    };
    await open(routes, withDependency);
    await nextFrame();
    const arrow = editor
      .getCurrentPageShapes()
      .find((shape) => shape.type === "arrow");
    if (!arrow) throw new Error("no arrow drawn");
    editor.updateShape({ id: arrow.id, type: "arrow", props: { bend: -80 } });
    const document = readCanvasDocument(editor);

    await open(routes, withDependency, document);
    await nextFrame();

    const arrows = editor
      .getCurrentPageShapes()
      .filter((shape) => shape.type === "arrow");
    expect(arrows).toHaveLength(1);
    expect(arrows[0]).toMatchObject({ id: arrow.id, props: { bend: -80 } });
  });

  it("another writer's save of a different box neither reloads the canvas nor loses this move", async () => {
    const routes = fakePlacementRoutes(initial);
    const placements = await open(routes);
    const shapeA = boxOf("a").id;

    await drag("a", { x: 200, y: 120 });
    routes.save({
      kind: "goal",
      lineageId: "goal-b-lineage",
      x: 200,
      y: 220,
      w: 260,
      h: 112,
    });
    placements.adoptDatabase(routes.rows());
    await nextFrame();

    expect(boxOf("a")).toMatchObject({ id: shapeA, x: 240, y: 180 });
    expect(boxOf("b")).toMatchObject({ x: 200, y: 220 });

    await saved(placements);
    placements.adoptDatabase(routes.rows());
    await nextFrame();
    expect(boxOf("a")).toMatchObject({ id: shapeA, x: 240, y: 180 });
    expect(routes.writes.map((w) => w.type === "place" && w.id)).toEqual(["a"]);
  });

  it("a Placement whose Lineage is not in the shown Draft draws nothing and raises no drift", async () => {
    const routes = fakePlacementRoutes([
      ...initial,
      {
        kind: "goal",
        lineageId: "goal-elsewhere",
        x: 0,
        y: 900,
        w: 260,
        h: 112,
      },
      {
        kind: "lesson",
        lineageId: "lesson-elsewhere",
        x: 900,
        y: 0,
        w: 560,
        h: 320,
      },
    ]);
    await open(routes);

    expect(
      goalBoxes(editor)
        .map((box) => box.props.goalId)
        .sort()
    ).toEqual(["a", "b"]);
    expect(lessonBoxes(editor)).toHaveLength(1);
    const drift = runtime?.drift.get();
    expect(drift?.deletedGoalBoxes).toEqual([]);
    expect(drift?.deletedLessonBoxes).toEqual([]);
    expect(drift?.unplacedGoals).toEqual([]);
    expect(routes.writes).toEqual([]);
  });

  it("a goal restored with a new id is drawn at its Lineage's last Placement", async () => {
    const routes = fakePlacementRoutes(initial);
    const restored: PlanningSeed = {
      ...draft,
      goals: draft.goals.map((goal) =>
        goal.id === "a" ? { ...goal, id: "a-restored" } : goal
      ),
    };
    await open(routes, restored);

    expect(boxOf("a-restored")).toMatchObject({ x: 40, y: 60 });
    expect(goalBoxes(editor)).toHaveLength(2);
    expect(routes.writes).toEqual([]);
  });
});

describe("a goal's box inside its Lesson's box", () => {
  const away: SavedPlacement[] = [
    {
      kind: "lesson",
      lineageId: "lesson-lineage",
      x: 1000,
      y: 500,
      w: 560,
      h: 400,
    },
    { kind: "goal", lineageId: "goal-a-lineage", x: 40, y: 80, w: 260, h: 112 },
    {
      kind: "goal",
      lineageId: "goal-b-lineage",
      x: 40,
      y: 220,
      w: 260,
      h: 112,
    },
  ];

  const lessonBox = () => {
    const [box] = lessonBoxes(editor);
    if (!box) throw new Error("no Lesson box");
    return box;
  };

  it("is drawn as a child of it, its Placement relative to the box", async () => {
    await open(fakePlacementRoutes(away));

    expect(boxOf("a")).toMatchObject({
      parentId: lessonBox().id,
      x: 40,
      y: 80,
    });
    expect(centreOf(boxOf("a").id)).toMatchObject({ x: 1170, y: 636 });
  });

  it("moves with a dragged Lesson box, which saves the Lesson's Placement alone; a reload shows them in place", async () => {
    const routes = fakePlacementRoutes(away);
    const placements = await open(routes);
    const a = centreOf(boxOf("a").id);
    const b = centreOf(boxOf("b").id);

    const grab = { x: 1500, y: 860 };
    editor.setCurrentTool("select");
    editor.selectNone();
    editor.centerOnPoint(grab);
    pointer("pointer_down", grab);
    pointer("pointer_move", { x: grab.x + 150, y: grab.y + 100 });
    pointer("pointer_move", { x: grab.x + 300, y: grab.y + 200 });
    pointer("pointer_up", { x: grab.x + 300, y: grab.y + 200 });
    await nextFrame();
    await nextFrame();
    await saved(placements);

    expect(routes.writes).toEqual([
      {
        type: "place",
        kind: "lesson",
        id: "lesson-1",
        spot: { x: 1300, y: 700, w: 560, h: 400 },
      },
    ]);
    expect(centreOf(boxOf("a").id)).toMatchObject({
      x: a.x + 300,
      y: a.y + 200,
    });

    await open(routes);
    expect(centreOf(boxOf("a").id)).toMatchObject({
      x: a.x + 300,
      y: a.y + 200,
    });
    expect(centreOf(boxOf("b").id)).toMatchObject({
      x: b.x + 300,
      y: b.y + 200,
    });
    expect(boxOf("a")).toMatchObject({ x: 40, y: 80 });
  });

  it("dropped into the box saves its Placement relative to the box", async () => {
    const withC: PlanningSeed = {
      ...draft,
      goals: [
        ...draft.goals,
        {
          id: "c",
          lineageId: "goal-c-lineage",
          lessonId: null,
          sectionId: null,
          title: "Infer a synthetic return",
          priority: 2,
        },
      ],
    };
    const routes = fakePlacementRoutes(
      [
        ...away,
        {
          kind: "goal",
          lineageId: "goal-c-lineage",
          x: 0,
          y: 0,
          w: 260,
          h: 112,
        },
      ],
      withC
    );
    const placements = await open(routes, withC);
    expect(boxOf("c").parentId).toBe(editor.getCurrentPageId());

    await drag("c", { x: 1200, y: 750 });
    await nextFrame();
    await saved(placements);

    expect(boxOf("c")).toMatchObject({
      parentId: lessonBox().id,
      x: 200,
      y: 250,
    });
    expect(routes.writes.at(-1)).toEqual({
      type: "place",
      kind: "goal",
      id: "c",
      spot: { x: 200, y: 250, w: 260, h: 112 },
    });
    expect(
      routes.rows().find((p) => p.lineageId === "goal-c-lineage")
    ).toMatchObject({ x: 200, y: 250 });
  });

  it("saved on the page before goals were children is turned relative on first open", async () => {
    const routes = fakePlacementRoutes(away);
    await open(routes);
    editor.run(
      () => editor.reparentShapes([boxOf("a").id], editor.getCurrentPageId()),
      { history: "ignore" }
    );
    const legacy = readCanvasDocument(editor);
    const onPage = { x: boxOf("a").x, y: boxOf("a").y };
    expect(onPage).toEqual({ x: 1040, y: 580 });
    const legacyRoutes = fakePlacementRoutes(
      away.map((p) =>
        p.lineageId === "goal-a-lineage" ? { ...p, ...onPage } : p
      )
    );

    const placements = createPlacementStore({
      saved: legacyRoutes.rows(),
      database: legacyRoutes.database,
      onFailed: (error) => {
        throw error;
      },
      delayMs: 0,
    });
    await openDiagramOn(createInMemoryPlanningStore(draft, { newId: nextId }), {
      placements,
      document: legacy,
    });
    await nextFrame();
    await nextFrame();
    await saved(placements);

    expect(boxOf("a")).toMatchObject({
      parentId: lessonBox().id,
      x: 40,
      y: 80,
    });
    expect(legacyRoutes.writes).toEqual([
      {
        type: "place",
        kind: "goal",
        id: "a",
        spot: { x: 40, y: 80, w: 260, h: 112 },
      },
    ]);
  });
});
