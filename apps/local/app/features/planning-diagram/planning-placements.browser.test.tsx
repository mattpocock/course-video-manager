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

  it("is drawn on the page at its Placement, which is relative to the box", async () => {
    await open(fakePlacementRoutes(away));

    expect(boxOf("a")).toMatchObject({
      parentId: editor.getCurrentPageId(),
      x: 1040,
      y: 580,
    });
    expect(centreOf(boxOf("a").id)).toMatchObject({ x: 1170, y: 636 });
  });

  it("stays put when its Lesson box is dragged, its Placement resaved relative to the box; a reload shows them in place", async () => {
    const routes = fakePlacementRoutes(away);
    const placements = await open(routes);
    const a = centreOf(boxOf("a").id);
    const b = centreOf(boxOf("b").id);

    const grab = { x: 1500, y: 860 };
    editor.setCurrentTool("select");
    editor.selectNone();
    editor.centerOnPoint(grab);
    pointer("pointer_down", grab);
    pointer("pointer_move", { x: grab.x + 50, y: grab.y + 25 });
    pointer("pointer_move", { x: grab.x + 100, y: grab.y + 50 });
    pointer("pointer_up", { x: grab.x + 100, y: grab.y + 50 });
    await nextFrame();
    await nextFrame();
    await saved(placements);

    expect(centreOf(boxOf("a").id)).toMatchObject(a);
    expect(centreOf(boxOf("b").id)).toMatchObject(b);
    const last = (lineageId: string) =>
      routes.rows().find((p) => p.lineageId === lineageId);
    expect(last("lesson-lineage")).toMatchObject({ x: 1100, y: 550 });
    expect(last("goal-a-lineage")).toMatchObject({ x: -60, y: 30 });
    expect(last("goal-b-lineage")).toMatchObject({ x: -60, y: 170 });

    await open(routes);
    expect(centreOf(boxOf("a").id)).toMatchObject(a);
    expect(centreOf(boxOf("b").id)).toMatchObject(b);
  });

  it("left behind by its dragged Lesson box saves its Placement on the page", async () => {
    const routes = fakePlacementRoutes(away);
    const placements = await open(routes);
    const a = centreOf(boxOf("a").id);

    const grab = { x: 1500, y: 860 };
    editor.setCurrentTool("select");
    editor.selectNone();
    editor.centerOnPoint(grab);
    pointer("pointer_down", grab);
    pointer("pointer_move", { x: grab.x + 500, y: grab.y + 300 });
    pointer("pointer_move", { x: grab.x + 1000, y: grab.y + 600 });
    pointer("pointer_up", { x: grab.x + 1000, y: grab.y + 600 });
    for (let i = 0; i < 4; i++) await nextFrame();
    await saved(placements);

    expect(centreOf(boxOf("a").id)).toMatchObject(a);
    expect(
      routes.rows().find((p) => p.lineageId === "goal-a-lineage")
    ).toMatchObject({ x: 1040, y: 580 });

    const aLeft: PlanningSeed = {
      ...draft,
      goals: draft.goals.map((g) =>
        g.id === "a" ? { ...g, lessonId: null, sectionId: null } : g
      ),
    };
    await open(routes, aLeft);
    expect(centreOf(boxOf("a").id)).toMatchObject(a);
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
      parentId: editor.getCurrentPageId(),
      x: 1200,
      y: 750,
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

  const legacyDocument = (goal: { parentId: string; x: number; y: number }) => {
    const document = readCanvasDocument(editor);
    const store = Object.fromEntries(
      Object.entries(document.store).map(([id, record]) => {
        if (id === boxOf("a").id) return [id, { ...Object(record), ...goal }];
        if (id === boxOf("b").id)
          return [
            id,
            { ...Object(record), parentId: lessonBox().id, x: 40, y: 220 },
          ];
        if (id === "document:document")
          return [id, { ...Object(record), meta: {} }];
        return [id, record];
      })
    );
    return { ...document, store };
  };

  const reopen = async (
    saved: readonly SavedPlacement[],
    document: PlanningDocument
  ) => {
    const routes = fakePlacementRoutes(saved);
    const placements = createPlacementStore({
      saved: routes.rows(),
      database: routes.database,
      onFailed: (error) => {
        throw error;
      },
      delayMs: 0,
    });
    await openDiagramOn(createInMemoryPlanningStore(draft, { newId: nextId }), {
      placements,
      document,
    });
    for (let i = 0; i < 4; i++) await nextFrame();
    placements.flush();
    await placements.settled();
    return routes;
  };

  it("saved as a child of the box, before goals left it, is drawn on the page with no write", async () => {
    await open(fakePlacementRoutes(away));
    const nested = legacyDocument({ parentId: lessonBox().id, x: 40, y: 80 });

    const routes = await reopen(away, nested);

    expect(boxOf("a")).toMatchObject({
      parentId: editor.getCurrentPageId(),
      x: 1040,
      y: 580,
    });
    expect(routes.writes).toEqual([]);
  });

  it("saved on the page before goals were children is turned relative on first open", async () => {
    await open(fakePlacementRoutes(away));
    const onPage = { x: 1040, y: 580 };
    const legacy = legacyDocument({
      parentId: editor.getCurrentPageId(),
      ...onPage,
    });

    const routes = await reopen(
      away.map((p) =>
        p.lineageId === "goal-a-lineage" ? { ...p, ...onPage } : p
      ),
      legacy
    );

    expect(boxOf("a")).toMatchObject({
      parentId: editor.getCurrentPageId(),
      ...onPage,
    });
    expect(routes.writes).toEqual([
      {
        type: "place",
        kind: "goal",
        id: "a",
        spot: { x: 40, y: 80, w: 260, h: 112 },
      },
    ]);
  });
});
