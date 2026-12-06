import { describe, expect, it } from "vitest";
import type {
  LearningGoalDependency,
  PlanningSeed,
} from "@/packages/planning-diagram/store";
import {
  createDatabasePlanningStore,
  type DatabasePlanningStore,
  type DependencyWrite,
  type GoalWrite,
} from "@/packages/planning-diagram/database-store";
import {
  arrowCount,
  boxOf,
  centreOf,
  drawArrow,
  editor,
  loops,
  mountPlanningCanvas,
  nextFrame,
  nextId,
  openDiagramOn,
  pointer,
  runtime,
  seed,
} from "./planning-canvas-harness";

mountPlanningCanvas();

function fakePlanningRoutes() {
  const archived = new Set<string>();
  let rows: LearningGoalDependency[] = [...seed.dependencies];
  const writes: (GoalWrite | DependencyWrite)[] = [];
  const same = (a: LearningGoalDependency, b: LearningGoalDependency) =>
    a.prerequisiteId === b.prerequisiteId && a.dependentId === b.dependentId;
  const live = (d: LearningGoalDependency) =>
    !archived.has(d.prerequisiteId) && !archived.has(d.dependentId);
  return {
    writes,
    rows: () => rows,
    read: (): PlanningSeed => ({
      sections: seed.sections,
      lessons: seed.lessons,
      goals: seed.goals.filter((g) => !archived.has(g.id)),
      dependencies: rows.filter(live),
    }),
    database: {
      write(write: GoalWrite) {
        writes.push(write);
        if (write.type === "delete") archived.add(write.goalId);
        if (write.type === "restore") archived.delete(write.goal.id);
        return Promise.resolve({ ok: true as const, refusedLoops: [] });
      },
      writeSection: () => Promise.resolve({ ok: true as const }),
      writeDependency(write: DependencyWrite) {
        writes.push(write);
        const { dependency } = write;
        rows = rows.filter((d) => !same(d, dependency));
        if (write.type === "add-dependency") rows = [...rows, dependency];
        return Promise.resolve({ ok: true as const });
      },
    },
  };
}

async function openDiagramOnDatabase() {
  const server = fakePlanningRoutes();
  let store: DatabasePlanningStore | null = null;
  store = createDatabasePlanningStore({
    seed: server.read(),
    newId: nextId,
    database: server.database,
    onRefused: () => {},
    onLoopRefused: (loop) => loops.push(loop.join(" → ")),
    onFailed: () => {},
    revalidate: () => store?.adoptDatabase(server.read()),
  });
  await openDiagramOn(store);
  return { store, server };
}

describe("arrows between goal boxes, saved to the database", () => {
  const ab = { prerequisiteId: "a", dependentId: "b" };
  const bc = { prerequisiteId: "b", dependentId: "c" };
  const arrowBetween = (from: string, to: string) => {
    const found = editor.getCurrentPageShapes().find((shape) => {
      if (shape.type !== "arrow") return false;
      const ends = editor.getBindingsFromShape(shape, "arrow");
      const goalAt = (terminal: string) => {
        const bound = ends.find((e) => e.props.terminal === terminal);
        const box = bound && editor.getShape(bound.toId);
        return box && "goalId" in box.props ? box.props.goalId : null;
      };
      return goalAt("start") === from && goalAt("end") === to;
    });
    if (!found) throw new Error(`no arrow ${from} → ${to}`);
    return found;
  };

  it("drawing an arrow saves the dependency, and deleting it removes it", async () => {
    const { store, server } = await openDiagramOnDatabase();

    await drawArrow("b", "c");
    await store.settled();
    expect(server.rows()).toEqual([ab, bc]);

    editor.deleteShapes([arrowBetween("b", "c").id]);
    await nextFrame();
    await store.settled();

    expect(server.rows()).toEqual([ab]);
    expect(server.writes).toEqual([
      { type: "add-dependency", dependency: bc },
      { type: "remove-dependency", dependency: bc },
    ]);
  });

  it("drawing an arrow the way a hand does, a few pixels at a time from inside the first box, saves the dependency", async () => {
    const { store, server } = await openDiagramOnDatabase();
    const from = centreOf(boxOf("b").id);
    const to = centreOf(boxOf("c").id);
    editor.setCurrentTool("arrow");
    pointer("pointer_down", from);
    await nextFrame();
    for (let step = 1; step <= 10; step++) {
      const t = step / 10;
      pointer("pointer_move", {
        x: from.x + (to.x - from.x) * t + (step === 1 ? 6 : 0),
        y: from.y + (to.y - from.y) * t + (step === 1 ? 6 : 0),
      });
      await nextFrame();
    }
    pointer("pointer_up", to);
    await nextFrame();
    await nextFrame();
    await store.settled();

    expect(loops).toEqual([]);
    expect(server.rows()).toEqual([ab, bc]);
  });

  it("moving an arrow's end to another goal moves the dependency", async () => {
    const { store, server } = await openDiagramOnDatabase();
    const arrow = arrowBetween("a", "b");
    const binding = editor
      .getBindingsFromShape(arrow, "arrow")
      .find((b) => b.props.terminal === "end");
    if (!binding) throw new Error("no end binding");

    editor.updateBinding({ ...binding, toId: boxOf("c").id });
    await nextFrame();
    await store.settled();

    expect(server.rows()).toEqual([{ prerequisiteId: "a", dependentId: "c" }]);
  });

  it("refuses an arrow from a goal to itself, and saves nothing", async () => {
    const { store, server } = await openDiagramOnDatabase();
    const centre = centreOf(boxOf("c").id);
    editor.setCurrentTool("arrow");
    pointer("pointer_down", { x: centre.x - 20, y: centre.y });
    pointer("pointer_move", { x: centre.x, y: centre.y + 10 });
    pointer("pointer_move", { x: centre.x + 20, y: centre.y });
    pointer("pointer_up", { x: centre.x + 20, y: centre.y });
    await nextFrame();
    await nextFrame();
    await store.settled();

    expect(loops).toEqual([
      "Infer a synthetic return → Infer a synthetic return",
    ]);
    expect(arrowCount()).toBe(1);
    expect(server.writes).toEqual([]);
  });

  it("deleting a goal keeps its dependencies, and undo restores its arrows from the database", async () => {
    const { store, server } = await openDiagramOnDatabase();
    await drawArrow("b", "c");
    await store.settled();

    runtime?.approveDeletion(
      runtime.deletionRequest([boxOf("b").id], "delete")
    );
    editor.markHistoryStoppingPoint("delete b");
    editor.deleteShapes([boxOf("b").id]);
    await nextFrame();
    await store.settled();

    expect(arrowCount()).toBe(0);
    expect(store.getState().dependencies).toEqual([]);
    expect(server.rows()).toEqual([ab, bc]);

    runtime?.replay(() => editor.undo());
    await nextFrame();
    await store.settled();

    expect(store.getState().dependencies).toEqual([ab, bc]);
    expect(arrowCount()).toBe(2);
    expect(runtime?.drift.get().invalidArrows).toEqual([]);
    expect(server.writes).toEqual([
      { type: "add-dependency", dependency: bc },
      { type: "delete", goalId: "b" },
      { type: "restore", goal: seed.goals[1] },
    ]);
  });

  it("keeps an arrow to a shape that isn't a goal on the diagram only", async () => {
    const { store, server } = await openDiagramOnDatabase();
    const from = centreOf(boxOf("c").id);
    const to = { x: from.x + 600, y: from.y };
    editor.createShape({ type: "geo", x: to.x - 50, y: to.y - 50 });
    editor.setCurrentTool("arrow");
    pointer("pointer_down", from);
    pointer("pointer_move", { x: from.x + 300, y: from.y + 40 });
    pointer("pointer_move", to);
    pointer("pointer_up", to);
    await nextFrame();
    await nextFrame();
    await store.settled();

    expect(arrowCount()).toBe(2);
    expect(server.writes).toEqual([]);
  });
});
