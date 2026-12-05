import { useState } from "react";
import { beforeAll, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react/pure";
import { page, userEvent } from "@vitest/browser/context";
import { createMemoryRouter, RouterProvider } from "react-router";
import type { Editor, TLComponents, TLShapeId } from "tldraw";
import { DiagramEditor } from "@/features/diagrams/diagram-editor";
import { PlaygroundStatusProvider } from "@/features/diagrams/playground-status";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
  type PlanningStore,
} from "@/packages/planning-diagram/store";
import { goalBoxes } from "./canvas-facts";
import { LearningGoalShapeUtil } from "./learning-goal-shape";
import { PlanningRuntimeProvider } from "./planning-context";
import { PlanningContextMenu } from "./planning-context-menu";
import {
  createPlanningRuntime,
  type PlanningDeleteRequest,
  type PlanningRuntime,
} from "./planning-runtime";

const status = { reportError: () => {}, reportSuccess: () => {} };
const UTILS = [LearningGoalShapeUtil];
const COMPONENTS: TLComponents = { ContextMenu: PlanningContextMenu };

const seed: PlanningSeed = {
  sections: [{ id: "section-1", title: "Synthetic Section" }],
  goals: [
    { id: "a", sectionId: "section-1", title: "Read a synthetic annotation" },
    { id: "b", sectionId: "section-1", title: "Write a synthetic generic" },
    { id: "c", sectionId: "section-1", title: "Infer a synthetic return" },
  ],
  dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
};

let editor: Editor;
let showRuntime: (runtime: PlanningRuntime | null) => void = () => {};
let runtime: PlanningRuntime | null = null;
let loops: string[] = [];
let deleteRequests: PlanningDeleteRequest[] = [];

function Host({ onMount }: { onMount: (editor: Editor) => void }) {
  const [current, setCurrent] = useState<PlanningRuntime | null>(null);
  showRuntime = setCurrent;
  return (
    <PlanningRuntimeProvider value={current}>
      <DiagramEditor
        onMount={onMount}
        paletteHandlers={null}
        components={COMPONENTS}
        extraShapeUtils={UTILS}
      />
    </PlanningRuntimeProvider>
  );
}

beforeAll(async () => {
  editor = await new Promise<Editor>((resolve) => {
    const router = createMemoryRouter(
      [
        {
          id: "root",
          path: "/",
          loader: () => ({ tldrawLicenseKey: undefined }),
          HydrateFallback: () => null,
          element: (
            <PlaygroundStatusProvider value={status}>
              <div style={{ position: "fixed", inset: 0 }}>
                <Host onMount={resolve} />
              </div>
            </PlaygroundStatusProvider>
          ),
        },
      ],
      {
        hydrationData: {
          loaderData: { root: { tldrawLicenseKey: undefined } },
        },
      }
    );
    render(<RouterProvider router={router} />);
  });
});

const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

let ids = 0;
async function openDiagram(): Promise<PlanningStore> {
  runtime?.dispose();
  editor.run(() => editor.deleteShapes([...editor.getCurrentPageShapeIds()]), {
    history: "ignore",
  });
  const store = createInMemoryPlanningStore(seed, {
    newId: () => `new-${++ids}`,
  });
  loops = [];
  deleteRequests = [];
  runtime = createPlanningRuntime(editor, {
    store,
    onLoopRefused: (loop) => loops.push(loop),
    onDeleteRequested: (request) => deleteRequests.push(request),
  });
  runtime.layOutEverything();
  editor.clearHistory();
  showRuntime(runtime);
  await nextFrame();
  return store;
}

const boxOf = (goalId: string) => {
  const box = goalBoxes(editor).find((b) => b.props.goalId === goalId);
  if (!box) throw new Error(`no box for ${goalId}`);
  return box;
};

const centreOf = (shapeId: TLShapeId) => {
  const bounds = editor.getShapePageBounds(shapeId);
  if (!bounds) throw new Error("no bounds");
  return bounds.center;
};

const pointer = (
  name: "pointer_down" | "pointer_move" | "pointer_up",
  at: { x: number; y: number }
) => {
  const screen = editor.pageToScreen(at);
  editor.dispatch({
    type: "pointer",
    target: "canvas",
    name,
    point: { x: screen.x, y: screen.y, z: 0.5 },
    pointerId: 1,
    button: 0,
    isPen: false,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    accelKey: false,
  });
};

async function drawArrow(fromGoal: string, toGoal: string) {
  const from = centreOf(boxOf(fromGoal).id);
  const to = centreOf(boxOf(toGoal).id);
  editor.setCurrentTool("arrow");
  pointer("pointer_down", from);
  pointer("pointer_move", { x: (from.x + to.x) / 2, y: from.y + 40 });
  pointer("pointer_move", to);
  pointer("pointer_up", to);
  await nextFrame();
  await nextFrame();
}

const arrowCount = () =>
  editor.getCurrentPageShapes().filter((shape) => shape.type === "arrow")
    .length;

describe("drawing an arrow", () => {
  it("records a dependency between two boxes", async () => {
    const store = await openDiagram();

    await drawArrow("b", "c");

    expect(store.getState().dependencies).toContainEqual({
      prerequisiteId: "b",
      dependentId: "c",
    });
    expect(arrowCount()).toBe(2);
  });

  it("takes a refused arrow off the canvas, says why, and leaves nothing to undo", async () => {
    const store = await openDiagram();

    await drawArrow("b", "a");

    expect(loops).toEqual([
      "Write a synthetic generic → Read a synthetic annotation → Write a synthetic generic",
    ]);
    expect(arrowCount()).toBe(1);
    expect(store.getState().dependencies).toEqual(seed.dependencies);
    expect(editor.getCanUndo()).toBe(false);
    expect(editor.getCanRedo()).toBe(false);
  });

  it("after a refusal, undo reverses the edit before it", async () => {
    await openDiagram();
    await drawArrow("b", "c");

    await drawArrow("c", "a");
    runtime?.replay(() => editor.undo());
    await nextFrame();

    expect(loops).toHaveLength(1);
    expect(arrowCount()).toBe(1);
    expect(editor.getCanUndo()).toBe(false);
  });
});

describe("restoring a goal an agent deleted", () => {
  it("brings back every dependency it had, including ones no arrow drew", async () => {
    const store = await openDiagram();
    store.addDependency({ prerequisiteId: "b", dependentId: "c" });
    store.deleteGoal("b");

    runtime?.restoreBox(boxOf("b").id);

    expect(store.getState().dependencies).toEqual([
      { prerequisiteId: "a", dependentId: "b" },
      { prerequisiteId: "b", dependentId: "c" },
    ]);
  });

  it("says which of them would now close a loop, and leaves that one out", async () => {
    const store = await openDiagram();
    store.addDependency({ prerequisiteId: "b", dependentId: "c" });
    store.deleteGoal("b");
    store.addDependency({ prerequisiteId: "c", dependentId: "a" });

    runtime?.restoreBox(boxOf("b").id);

    expect(loops).toEqual([
      "Write a synthetic generic → Infer a synthetic return → Read a synthetic annotation → Write a synthetic generic",
    ]);
    expect(store.getState().dependencies).toEqual([
      { prerequisiteId: "c", dependentId: "a" },
      { prerequisiteId: "a", dependentId: "b" },
    ]);
  });
});

describe("the right-click menu on a box", () => {
  const rightClick = async (title: string) => {
    await userEvent.click(page.getByText(title), { button: "right" });
  };

  it("offers a live goal's actions, and Delete asks first", async () => {
    await openDiagram();

    await rightClick("Infer a synthetic return");
    await expect
      .element(page.getByText("Rename", { exact: true }))
      .toBeVisible();
    await expect.element(page.getByText("Section Colour")).toBeVisible();
    await page.getByText("Delete…").click();

    expect(deleteRequests).toEqual([
      expect.objectContaining({
        via: "delete",
        goals: [{ goalId: "c", title: "Infer a synthetic return" }],
      }),
    ]);
  });

  it("offers Restore to Database on a box whose goal was deleted", async () => {
    const store = await openDiagram();
    store.deleteGoal("c");
    await nextFrame();

    await rightClick("Infer a synthetic return");
    await page.getByText("Restore to Database").click();

    expect(store.getState().goals.map((goal) => goal.id)).toContain("c");
  });

  it("changes the box's Section colour", async () => {
    await openDiagram();

    await rightClick("Read a synthetic annotation");
    await page.getByText("Section Colour").hover();
    await page.getByText("Pink", { exact: true }).click();

    expect(runtime?.colourOf("section-1")).toBe("pink");
  });
});
