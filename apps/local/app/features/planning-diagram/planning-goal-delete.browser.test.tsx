import { describe, expect, it } from "vitest";
import type { PlanningStore } from "@/packages/planning-diagram/store";
import {
  boxOf,
  editor,
  mountPlanningCanvas,
  nextFrame,
  openDiagram,
  runtime,
  seed,
} from "./planning-canvas-harness";

mountPlanningCanvas();

const goalOf = (store: PlanningStore, goalId: string) =>
  store.getState().goals.find((goal) => goal.id === goalId);

describe("deleting goals on the canvas", () => {
  it("deletes every selected goal at once, and one undo brings them all back", async () => {
    const store = await openDiagram();

    runtime?.requestDeletion([boxOf("a").id, boxOf("b").id]);
    await nextFrame();
    await nextFrame();

    expect(store.getState().goals.map((g) => g.id)).toEqual(["c"]);
    expect(store.getState().dependencies).toEqual([]);

    runtime?.replay(() => editor.undo());
    await nextFrame();
    await nextFrame();

    expect(
      store
        .getState()
        .goals.map((g) => g.id)
        .sort()
    ).toEqual(["a", "b", "c"]);
    expect(store.getState().dependencies).toEqual(seed.dependencies);
  });

  it("the eraser deletes a goal and its dependencies too, asking nothing", async () => {
    const store = await openDiagram();

    editor.setCurrentTool("eraser");
    editor.deleteShapes([boxOf("b").id]);
    editor.setCurrentTool("select");
    await nextFrame();
    await nextFrame();

    expect(goalOf(store, "b")).toBeUndefined();
    expect(store.getState().dependencies).toEqual([]);
  });
});
