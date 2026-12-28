import { describe, expect, it } from "vitest";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
} from "@/packages/planning-diagram/store";
import {
  createDiagramLayoutStore,
  type DiagramLayoutStore,
  type LayoutWrite,
  type SavedLayoutRow,
} from "@/packages/planning-diagram/diagram-layout-store";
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

const initial: SavedLayoutRow[] = [
  { kind: "lesson", lineageId: "lesson-lineage", x: 0, y: 0, w: 560, h: 400 },
  { kind: "goal", lineageId: "goal-a-lineage", x: 40, y: 60, w: 260, h: 112 },
  { kind: "goal", lineageId: "goal-b-lineage", x: 40, y: 200, w: 260, h: 112 },
];

function fakeLayoutRoutes(
  saved: readonly SavedLayoutRow[],
  seed: PlanningSeed = draft
) {
  const lineages = new Map<string, string>([
    ...seed.lessons.map((l): [string, string] => [l.id, l.lineageId ?? l.id]),
    ...seed.goals.map((g): [string, string] => [g.id, g.lineageId ?? g.id]),
  ]);
  let rows = [...saved];
  const writes: LayoutWrite[] = [];
  const key = (p: { kind: string; lineageId: string }) =>
    `${p.kind}:${p.lineageId}`;
  const save = (layoutRow: SavedLayoutRow) => {
    rows = [...rows.filter((p) => key(p) !== key(layoutRow)), layoutRow];
  };
  return {
    writes,
    rows: () => rows,
    save,
    database: {
      write(write: LayoutWrite) {
        writes.push(write);
        if (write.type === "place") {
          const lineageId = lineages.get(write.id) ?? write.id;
          save({ kind: write.kind, lineageId, ...write.spot });
        }
        if (write.type === "bend") {
          const lineageId = lineages.get(write.prerequisiteId) ?? "";
          const dependentLineageId = lineages.get(write.dependentId) ?? "";
          const bendKey = `bend:${lineageId}:${dependentLineageId}`;
          rows = rows.filter((p) =>
            p.kind === "bend"
              ? `bend:${p.lineageId}:${p.dependentLineageId}` !== bendKey
              : true
          );
          if (write.look)
            rows = [
              ...rows,
              { kind: "bend", lineageId, dependentLineageId, look: write.look },
            ];
        }
        return Promise.resolve();
      },
    },
  };
}

type Routes = ReturnType<typeof fakeLayoutRoutes>;

async function open(
  routes: Routes,
  seed: PlanningSeed = draft,
  document?: PlanningDocument
) {
  const diagramLayout = createDiagramLayoutStore({
    saved: routes.rows(),
    database: routes.database,
    onFailed: (error) => {
      throw error;
    },
    delayMs: 0,
  });
  await openDiagramOn(createInMemoryPlanningStore(seed, { newId: nextId }), {
    diagramLayout,
    document,
  });
  return diagramLayout;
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

async function saved(diagramLayout: DiagramLayoutStore) {
  diagramLayout.flush();
  await diagramLayout.settled();
}

describe("The Diagram Layout", () => {
  it("draws each box at its position, keyed by Lineage", async () => {
    await open(fakeLayoutRoutes(initial));

    expect(boxOf("a")).toMatchObject({ x: 40, y: 60 });
    expect(boxOf("b")).toMatchObject({ x: 40, y: 200 });
    expect(lessonBoxes(editor).map((box) => box.props.lessonId)).toEqual([
      "lesson-1",
    ]);
  });

  it("moving a box saves that box's position alone, and it survives a reload", async () => {
    const routes = fakeLayoutRoutes(initial);
    const diagramLayout = await open(routes);

    await drag("a", { x: 200, y: 120 });
    await saved(diagramLayout);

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

  const withDependency: PlanningSeed = {
    ...draft,
    dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
  };
  const drawnArrows = () =>
    editor.getCurrentPageShapes().filter((shape) => shape.type === "arrow");
  const bendTheArrow = async (props: Record<string, unknown>) => {
    const [arrow] = drawnArrows();
    if (!arrow) throw new Error("no arrow drawn");
    editor.updateShape({ id: arrow.id, type: "arrow", props });
    await nextFrame();
  };

  it("a bent arrow between two goals saves its bend by the goals' Lineages, not in the document, and keeps it through a reload", async () => {
    const routes = fakeLayoutRoutes(initial);
    const diagramLayout = await open(routes, withDependency);
    await nextFrame();
    await bendTheArrow({ bend: -80 });
    await saved(diagramLayout);
    const document = readCanvasDocument(editor);

    expect(routes.writes).toEqual([
      {
        type: "bend",
        prerequisiteId: "a",
        dependentId: "b",
        look: { kind: "arc", bend: -80, elbowMidPoint: 0.5 },
      },
    ]);
    expect(
      Object.values(document.store).filter(
        (record) =>
          typeof record === "object" &&
          record !== null &&
          "type" in record &&
          record.type === "arrow"
      )
    ).toEqual([]);

    await open(routes, withDependency, document);
    await nextFrame();
    await nextFrame();

    expect(drawnArrows()).toHaveLength(1);
    expect(drawnArrows()[0]).toMatchObject({ props: { bend: -80 } });
  });

  it("keeps an arrow's bend while the shown Draft lacks its dependency, and bends it again when the dependency is back", async () => {
    const routes = fakeLayoutRoutes(initial);
    const diagramLayout = await open(routes, withDependency);
    await nextFrame();
    await bendTheArrow({ kind: "elbow", elbowMidPoint: 0.25 });
    await saved(diagramLayout);

    await open(routes, draft);
    await nextFrame();
    expect(drawnArrows()).toEqual([]);
    await open(routes, withDependency);
    await nextFrame();
    await nextFrame();

    expect(drawnArrows()).toHaveLength(1);
    expect(drawnArrows()[0]).toMatchObject({
      props: { kind: "elbow", elbowMidPoint: 0.25 },
    });
    expect(routes.rows().filter((row) => row.kind === "bend")).toHaveLength(1);
  });

  it("straightening a bent arrow removes its bend", async () => {
    const routes = fakeLayoutRoutes(initial);
    const diagramLayout = await open(routes, withDependency);
    await nextFrame();
    await bendTheArrow({ bend: 60 });
    await bendTheArrow({ bend: 0 });
    await saved(diagramLayout);

    expect(routes.rows().filter((row) => row.kind === "bend")).toEqual([]);
  });

  it("bends an arrow another writer bent, when the database is read again", async () => {
    const routes = fakeLayoutRoutes(initial);
    const diagramLayout = await open(routes, withDependency);
    await nextFrame();

    diagramLayout.adoptDatabase([
      ...routes.rows(),
      {
        kind: "bend",
        lineageId: "goal-a-lineage",
        dependentLineageId: "goal-b-lineage",
        look: { kind: "arc", bend: 30, elbowMidPoint: 0.5 },
      },
    ]);
    await nextFrame();

    expect(drawnArrows()[0]).toMatchObject({ props: { bend: 30 } });
    await saved(diagramLayout);
    expect(routes.writes).toEqual([]);
  });

  it("another writer's save of a different box neither reloads the canvas nor loses this move", async () => {
    const routes = fakeLayoutRoutes(initial);
    const diagramLayout = await open(routes);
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
    diagramLayout.adoptDatabase(routes.rows());
    await nextFrame();

    expect(boxOf("a")).toMatchObject({ id: shapeA, x: 240, y: 180 });
    expect(boxOf("b")).toMatchObject({ x: 200, y: 220 });

    await saved(diagramLayout);
    diagramLayout.adoptDatabase(routes.rows());
    await nextFrame();
    expect(boxOf("a")).toMatchObject({ id: shapeA, x: 240, y: 180 });
    expect(routes.writes.map((w) => w.type === "place" && w.id)).toEqual(["a"]);
  });

  it("a position whose Lineage is not in the shown Draft draws nothing and raises no drift", async () => {
    const routes = fakeLayoutRoutes([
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
    expect(drift?.unplacedGoals).toEqual([]);
    expect(routes.writes).toEqual([]);
  });

  it("a goal restored with a new id is drawn at its Lineage's last position", async () => {
    const routes = fakeLayoutRoutes(initial);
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
  const away: SavedLayoutRow[] = [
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

  it("is drawn on the page at its position, which is relative to the box", async () => {
    await open(fakeLayoutRoutes(away));

    expect(boxOf("a")).toMatchObject({
      parentId: editor.getCurrentPageId(),
      x: 1040,
      y: 580,
    });
    expect(centreOf(boxOf("a").id)).toMatchObject({ x: 1170, y: 636 });
  });

  it("stays put when its Lesson box is dragged, its position resaved relative to the box; a reload shows them in place", async () => {
    const routes = fakeLayoutRoutes(away);
    const diagramLayout = await open(routes);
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
    await saved(diagramLayout);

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

  it("left behind by its dragged Lesson box saves its position on the page", async () => {
    const routes = fakeLayoutRoutes(away);
    const diagramLayout = await open(routes);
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
    await saved(diagramLayout);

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

  it("dropped into the box saves its position relative to the box", async () => {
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
    const routes = fakeLayoutRoutes(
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
    const diagramLayout = await open(routes, withC);
    expect(boxOf("c").parentId).toBe(editor.getCurrentPageId());

    await drag("c", { x: 1200, y: 750 });
    await nextFrame();
    await saved(diagramLayout);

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
});
