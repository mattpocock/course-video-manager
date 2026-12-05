import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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
import { PlanningTray } from "./planning-tray";
import { PRIORITY_STYLES } from "@/components/priority-selector";
import {
  createPlanningRuntime,
  type PlanningDeleteRequest,
  type PlanningRuntime,
} from "./planning-runtime";

const status = { reportError: () => {}, reportSuccess: () => {} };
const UTILS = [LearningGoalShapeUtil];
const COMPONENTS: TLComponents = { ContextMenu: PlanningContextMenu };

const seed: PlanningSeed = {
  sections: [
    { id: "section-1", title: "Synthetic Section" },
    { id: "section-2", title: "Second Synthetic Section" },
  ],
  goals: [
    {
      id: "a",
      sectionId: "section-1",
      title: "Read a synthetic annotation",
      priority: 2,
    },
    {
      id: "b",
      sectionId: "section-1",
      title: "Write a synthetic generic",
      priority: 2,
    },
    {
      id: "c",
      sectionId: "section-1",
      title: "Infer a synthetic return",
      priority: 2,
    },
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
  editor.menus.clearOpenMenus();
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

describe("while an arrow is being dragged", () => {
  it("doesn't call it invalid before the drag ends", async () => {
    await openDiagram();
    const from = centreOf(boxOf("b").id);
    const to = centreOf(boxOf("c").id);
    editor.setCurrentTool("arrow");
    pointer("pointer_down", from);
    pointer("pointer_move", { x: (from.x + to.x) / 2, y: from.y + 40 });
    pointer("pointer_move", to);
    await nextFrame();

    expect(runtime?.drift.get().invalidArrows).toEqual([]);

    pointer("pointer_up", to);
    await nextFrame();
    await nextFrame();
    expect(runtime?.drift.get().invalidArrows).toEqual([]);
  });
});

describe("restoring a goal an agent deleted", () => {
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

const goalOf = (store: PlanningStore, goalId: string) =>
  store.getState().goals.find((goal) => goal.id === goalId);

describe("editing a box's text", () => {
  it("double-clicking a box edits its goal's title in place", async () => {
    const store = await openDiagram();

    await userEvent.dblClick(page.getByText("Infer a synthetic return"));
    const input = page.getByRole("textbox", { name: "Learning goal title" });
    await expect.element(input).toHaveFocus();
    await userEvent.keyboard("Infer a renamed return{Enter}");

    expect(goalOf(store, "c")?.title).toBe("Infer a renamed return");
    await expect
      .element(page.getByText("Infer a renamed return"))
      .toBeVisible();
  });

  const startEditing = async (title: string) => {
    await userEvent.dblClick(page.getByText(title));
    const input = page.getByRole("textbox", { name: "Learning goal title" });
    await expect.element(input).toHaveFocus();
  };

  it("clicking outside the box saves the edit", async () => {
    const store = await openDiagram();

    await startEditing("Write a synthetic generic");
    await userEvent.keyboard("Write a clicked-away generic");
    await userEvent.click(page.getByText("Read a synthetic annotation"));

    expect(goalOf(store, "b")?.title).toBe("Write a clicked-away generic");
    await expect
      .element(page.getByText("Write a clicked-away generic"))
      .toBeVisible();
  });

  it("the edit ending any other way saves it too", async () => {
    const store = await openDiagram();

    await startEditing("Infer a synthetic return");
    await userEvent.keyboard("Infer an ended return");
    editor.setEditingShape(null);
    await nextFrame();

    expect(goalOf(store, "c")?.title).toBe("Infer an ended return");
  });

  it("Escape cancels the edit, and an unchanged title writes nothing", async () => {
    const store = await openDiagram();
    const renames = vi.spyOn(store, "renameGoal");

    await startEditing("Read a synthetic annotation");
    await userEvent.keyboard("Read a cancelled annotation{Escape}");
    expect(goalOf(store, "a")?.title).toBe("Read a synthetic annotation");

    await startEditing("Write a synthetic generic");
    editor.setEditingShape(null);
    await nextFrame();
    expect(renames).not.toHaveBeenCalled();
  });
});

describe("Move to Section", () => {
  it("moves every selected goal, keeps their arrows, and undoes in one step", async () => {
    const store = await openDiagram();
    editor.select(boxOf("a").id, boxOf("b").id);

    await userEvent.click(page.getByText("Read a synthetic annotation"), {
      button: "right",
    });
    await page.getByText("Move to Section").hover();
    await page.getByText("Second Synthetic Section", { exact: true }).click();

    expect(goalOf(store, "a")?.sectionId).toBe("section-2");
    expect(goalOf(store, "b")?.sectionId).toBe("section-2");
    expect(store.getState().dependencies).toEqual(seed.dependencies);
    expect(arrowCount()).toBe(1);
    await expect
      .element(page.getByText("Second Synthetic Section").first())
      .toBeVisible();

    runtime?.replay(() => editor.undo());
    await nextFrame();

    expect(goalOf(store, "a")?.sectionId).toBe("section-1");
    expect(goalOf(store, "b")?.sectionId).toBe("section-1");
  });
});

describe("taking a box off the canvas without deleting its goal", () => {
  it("Cut sends its goal back to the tray, keeping its dependencies", async () => {
    const store = await openDiagram();
    editor.select(boxOf("b").id);

    editor.deleteShapes([boxOf("b").id]);
    await nextFrame();
    await nextFrame();

    expect(goalOf(store, "b")).toBeDefined();
    expect(runtime?.drift.get().unplacedGoals.map((g) => g.id)).toEqual(["b"]);
    expect(store.getState().dependencies).toEqual(seed.dependencies);
    expect(arrowCount()).toBe(0);
  });

  it("placing the goal again brings back its arrows to placed goals", async () => {
    const store = await openDiagram();
    runtime?.unplace([boxOf("b").id]);
    await nextFrame();

    runtime?.placeGoal("b");
    await nextFrame();
    await nextFrame();

    expect(arrowCount()).toBe(1);
    expect(runtime?.drift.get().ghostDependencies).toEqual([]);
    expect(store.getState().dependencies).toEqual(seed.dependencies);
  });

  it("undoing the placement sends it back without losing its dependencies", async () => {
    const store = await openDiagram();
    runtime?.unplace([boxOf("b").id]);
    await nextFrame();
    runtime?.placeGoal("b");
    await nextFrame();

    runtime?.replay(() => editor.undo());
    await nextFrame();
    await nextFrame();

    expect(arrowCount()).toBe(0);
    expect(store.getState().dependencies).toEqual(seed.dependencies);
  });
});

describe("a goal's priority", () => {
  it("shows on the box, and right-click sets it on every selected goal in one undo step", async () => {
    const store = await openDiagram();
    store.setGoalPriority("c", 5);
    await nextFrame();
    await expect.element(page.getByText("P5")).toBeVisible();
    editor.select(boxOf("a").id, boxOf("b").id);

    await userEvent.click(page.getByText("Read a synthetic annotation"), {
      button: "right",
    });
    await page.getByText("Priority", { exact: true }).hover();
    await page.getByText("P1", { exact: true }).click();

    expect(goalOf(store, "a")?.priority).toBe(1);
    expect(goalOf(store, "b")?.priority).toBe(1);

    runtime?.replay(() => editor.undo());
    await nextFrame();

    expect(goalOf(store, "a")?.priority).toBe(2);
    expect(goalOf(store, "b")?.priority).toBe(2);
  });
});

describe("the right-click menu on an unplaced goal", () => {
  let tray: { unmount: () => void } | null = null;
  afterEach(() => {
    tray?.unmount();
    tray = null;
  });
  const unplaceB = async () => {
    runtime?.unplace([boxOf("b").id]);
    await nextFrame();
    const current = runtime;
    if (!current) throw new Error("no runtime");
    tray = render(
      <div
        style={{ position: "fixed", top: 0, right: 0, bottom: 0, zIndex: 1000 }}
      >
        <PlanningTray runtime={current} />
      </div>
    );
  };
  const trayRow = (title: string) =>
    page.getByRole("complementary").getByRole("button", { name: title });

  it("offers Delete Learning Goal, which asks first like the canvas", async () => {
    await openDiagram();
    await unplaceB();

    await userEvent.click(trayRow("Write a synthetic generic"), {
      button: "right",
    });
    await page.getByText("Delete Learning Goal…").click();

    expect(deleteRequests).toEqual([
      {
        via: "tray",
        shapeIds: [],
        goals: [{ goalId: "b", title: "Write a synthetic generic" }],
      },
    ]);
  });

  it("deletes the goal with its dependencies, and undo puts it back in the tray", async () => {
    const store = await openDiagram();
    await unplaceB();

    runtime?.deleteUnplacedGoals(["b"]);
    await nextFrame();

    expect(goalOf(store, "b")).toBeUndefined();
    expect(store.getState().dependencies).toEqual([]);
    await expect
      .element(trayRow("Write a synthetic generic"))
      .not.toBeInTheDocument();

    runtime?.replay(() => editor.undo());
    await nextFrame();

    expect(goalOf(store, "b")).toBeDefined();
    expect(store.getState().dependencies).toEqual(seed.dependencies);
    expect(runtime?.drift.get().unplacedGoals.map((g) => g.id)).toEqual(["b"]);

    runtime?.replay(() => editor.redo());
    await nextFrame();

    expect(goalOf(store, "b")).toBeUndefined();
  });

  it("shows the goal's priority in the app's P1/P2/P3 colours", async () => {
    await openDiagram();
    await unplaceB();

    await expect
      .element(trayRow("Write a synthetic generic").getByText("P2"))
      .toHaveClass(PRIORITY_STYLES[2]);
  });
});

describe("the Section menu in the tray", () => {
  let tray: { unmount: () => void } | null = null;
  afterEach(() => {
    tray?.unmount();
    tray = null;
  });
  const openTray = async () => {
    const store = await openDiagram();
    const current = runtime;
    if (!current) throw new Error("no runtime");
    tray = render(
      <div
        style={{ position: "fixed", top: 0, right: 0, bottom: 0, zIndex: 1000 }}
      >
        <PlanningTray runtime={current} />
      </div>
    );
    return store;
  };
  const sectionHeader = (title: string) =>
    page
      .getByRole("complementary")
      .getByRole("heading", { name: title, exact: true });
  const sectionTitles = (store: PlanningStore) =>
    store.getState().sections.map((s) => s.title);

  it("moves a Section down and up, and can't move past either end", async () => {
    const store = await openTray();

    await userEvent.click(sectionHeader("Synthetic Section"), {
      button: "right",
    });
    await expect
      .element(page.getByRole("menuitem", { name: "Move Up" }))
      .toHaveAttribute("data-disabled");
    await page.getByRole("menuitem", { name: "Move Down" }).click();

    expect(sectionTitles(store)).toEqual([
      "Second Synthetic Section",
      "Synthetic Section",
    ]);

    await userEvent.click(sectionHeader("Synthetic Section"), {
      button: "right",
    });
    await expect
      .element(page.getByRole("menuitem", { name: "Move Down" }))
      .toHaveAttribute("data-disabled");
    await page.getByRole("menuitem", { name: "Move Up" }).click();

    expect(sectionTitles(store)).toEqual([
      "Synthetic Section",
      "Second Synthetic Section",
    ]);
  });

  it("adds a Section after the one right-clicked, named in a dialog", async () => {
    const store = await openTray();

    await userEvent.click(sectionHeader("Synthetic Section"), {
      button: "right",
    });
    await page.getByRole("menuitem", { name: "Add Section After" }).click();
    await page.getByLabelText("Title").fill("Inserted Synthetic Section");
    await page.getByRole("button", { name: "Create Section" }).click();

    expect(sectionTitles(store)).toEqual([
      "Synthetic Section",
      "Inserted Synthetic Section",
      "Second Synthetic Section",
    ]);
    await expect
      .element(sectionHeader("Inserted Synthetic Section"))
      .toBeInTheDocument();
  });

  it("adds a Section at the end from the tray's foot", async () => {
    const store = await openTray();

    await page
      .getByRole("complementary")
      .getByRole("button", { name: "Add Section" })
      .click();
    await page.getByLabelText("Title").fill("Last Synthetic Section");
    await page.getByRole("button", { name: "Create Section" }).click();

    expect(sectionTitles(store).at(-1)).toBe("Last Synthetic Section");
  });
});
