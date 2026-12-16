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
import { goalBoxes, lessonBoxes } from "./canvas-facts";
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

function fakePlacementRoutes(saved: readonly SavedPlacement[]) {
  const lineages = new Map<string, string>([
    ...draft.lessons.map((l): [string, string] => [l.id, l.lineageId ?? l.id]),
    ...draft.goals.map((g): [string, string] => [g.id, g.lineageId ?? g.id]),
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

async function open(routes: Routes, seed: PlanningSeed = draft) {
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
  });
  return placements;
}

async function drag(goalId: string, by: { x: number; y: number }) {
  const from = centreOf(boxOf(goalId).id);
  editor.setCurrentTool("select");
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

    await drag("a", { x: 400, y: 120 });
    await saved(placements);

    expect(routes.writes).toEqual([
      {
        type: "place",
        kind: "goal",
        id: "a",
        spot: { x: 440, y: 180, w: 260, h: 112 },
      },
    ]);

    await open(routes);
    expect(boxOf("a")).toMatchObject({ x: 440, y: 180 });
    expect(boxOf("b")).toMatchObject({ x: 40, y: 200 });
  });

  it("another writer's save of a different box neither reloads the canvas nor loses this move", async () => {
    const routes = fakePlacementRoutes(initial);
    const placements = await open(routes);
    const shapeA = boxOf("a").id;

    await drag("a", { x: 400, y: 120 });
    routes.save({
      kind: "goal",
      lineageId: "goal-b-lineage",
      x: 900,
      y: 500,
      w: 260,
      h: 112,
    });
    placements.adoptDatabase(routes.rows());
    await nextFrame();

    expect(boxOf("a")).toMatchObject({ id: shapeA, x: 440, y: 180 });
    expect(boxOf("b")).toMatchObject({ x: 900, y: 500 });

    await saved(placements);
    placements.adoptDatabase(routes.rows());
    await nextFrame();
    expect(boxOf("a")).toMatchObject({ id: shapeA, x: 440, y: 180 });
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
