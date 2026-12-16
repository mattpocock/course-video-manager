import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react/pure";
import { page, userEvent } from "@vitest/browser/context";
import { toRichText } from "tldraw";
import {
  createInMemoryPlanningStore,
  type PlanningGoal,
  type PlanningStore,
} from "@/packages/planning-diagram/store";
import { PlanningTray } from "./planning-tray";
import { createTrayFolding } from "./tray-folding";
import {
  arrowCount,
  boxOf,
  centreOf,
  deleteRequests,
  drawArrow,
  editor,
  loops,
  mountPlanningCanvas,
  nextFrame,
  nextId,
  openDiagram,
  openDiagramOn,
  pointer,
  runtime,
  seed,
} from "./planning-canvas-harness";

mountPlanningCanvas();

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
  it("doesn't take it off for having no dependency before the drag ends", async () => {
    const store = await openDiagram();
    const from = centreOf(boxOf("b").id);
    const to = centreOf(boxOf("c").id);
    editor.setCurrentTool("arrow");
    pointer("pointer_down", from);
    pointer("pointer_move", { x: (from.x + to.x) / 2, y: from.y + 40 });
    pointer("pointer_move", to);
    await nextFrame();
    await nextFrame();

    expect(arrowCount()).toBe(2);

    pointer("pointer_up", to);
    await nextFrame();
    await nextFrame();
    expect(arrowCount()).toBe(2);
    expect(store.getState().dependencies).toContainEqual({
      prerequisiteId: "b",
      dependentId: "c",
    });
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
    const deleteGoal = page.getByTestId("context-menu.planning-delete-goal");
    await expect.element(deleteGoal).toHaveTextContent(/^Delete$/);
    await deleteGoal.click();

    expect(deleteRequests).toEqual([
      expect.objectContaining({
        via: "delete",
        goals: [{ goalId: "c", title: "Infer a synthetic return" }],
      }),
    ]);
  });

  it("shows exactly one Delete on a goal box, ours, not tldraw's too", async () => {
    await openDiagram();

    await rightClick("Infer a synthetic return");
    await expect
      .element(page.getByTestId("context-menu.planning-delete-goal"))
      .toBeVisible();

    expect(page.getByText("Delete", { exact: true }).elements()).toHaveLength(
      1
    );
    expect(page.getByTestId("context-menu.delete").elements()).toHaveLength(0);
  });

  it("offers only Remove from Diagram, no Delete, on a box whose goal was deleted", async () => {
    const store = await openDiagram();
    store.deleteGoal("c");
    await nextFrame();

    await rightClick("Infer a synthetic return");
    await expect
      .element(page.getByText("Remove from Diagram", { exact: true }))
      .toBeVisible();

    expect(page.getByText("Delete", { exact: true }).elements()).toHaveLength(
      0
    );
  });

  it("leaves tldraw's Delete on a note", async () => {
    await openDiagram();
    const { x, y } = editor.getViewportPageBounds();
    editor.createShape({
      type: "note",
      x: x + 20,
      y: y + 20,
      props: { richText: toRichText("Loose note") },
    });
    await nextFrame();

    await userEvent.click(page.getByTestId("canvas").getByText("Loose note"), {
      button: "right",
    });
    await expect.element(page.getByTestId("context-menu.delete")).toBeVisible();
    expect(page.getByText("Delete", { exact: true }).elements()).toHaveLength(
      1
    );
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

describe("a goal with no Lesson", () => {
  let tray: { unmount: () => void } | null = null;
  afterEach(() => {
    tray?.unmount();
    tray = null;
  });
  const free: PlanningGoal = {
    id: "free",
    lessonId: null,
    sectionId: null,
    title: "Name a synthetic idea",
    priority: 2,
  };
  const openWithFreeGoal = () =>
    openDiagramOn(
      createInMemoryPlanningStore(
        { ...seed, goals: [...seed.goals, free] },
        { newId: nextId }
      )
    );
  const showTray = () => {
    const current = runtime;
    if (!current) throw new Error("no runtime");
    tray = render(
      <div
        style={{ position: "fixed", top: 0, right: 0, bottom: 0, zIndex: 1000 }}
      >
        <PlanningTray
          runtime={current}
          folding={createTrayFolding("no-lesson-course")}
        />
      </div>
    );
  };
  const inTray = () => page.getByRole("complementary");

  it("waits unplaced in the No Lesson group, at the top of the tray", async () => {
    await openWithFreeGoal();
    runtime?.unplace([boxOf("free").id, boxOf("a").id]);
    await nextFrame();
    showTray();

    const headings = inTray().getByRole("heading", { level: 3 }).elements();
    expect(headings.map((h) => h.textContent)).toEqual([
      "No Lesson",
      "Synthetic Section",
      "Second Synthetic Section",
    ]);
    const noLesson = inTray().getByRole("region", { name: "No Lesson" });
    await expect
      .element(noLesson.getByRole("button", { name: free.title }))
      .toBeInTheDocument();
    await expect
      .element(
        noLesson.getByRole("button", { name: "Read a synthetic annotation" })
      )
      .not.toBeInTheDocument();
  });

  it("is what a new goal is, made from the No Lesson group", async () => {
    const store = await openDiagram();
    showTray();

    await inTray().getByRole("button", { name: "New learning goal" }).click();

    expect(store.getState().goals.at(-1)).toMatchObject({
      title: "New learning goal",
      lessonId: null,
      sectionId: null,
    });
  });

  it("says No Lesson on its box, and its menu offers no Move to Section or Section Colour", async () => {
    await openWithFreeGoal();
    editor.select(boxOf("free").id);

    await userEvent.click(page.getByText(free.title), { button: "right" });

    await expect
      .element(page.getByText("Edit Description", { exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByText("Move to Section"))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByText("Section Colour"))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByText("No Lesson", { exact: true }))
      .toBeVisible();
  });

  it("a goal in a Lesson offers no Move to Section either", async () => {
    await openDiagram();
    editor.select(boxOf("a").id);

    await userEvent.click(page.getByText("Read a synthetic annotation"), {
      button: "right",
    });

    await expect
      .element(page.getByText("Section Colour", { exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByText("Move to Section"))
      .not.toBeInTheDocument();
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
        <PlanningTray
          runtime={current}
          folding={createTrayFolding("unfolded-course")}
        />
      </div>
    );
  };
  const trayRow = (title: string) =>
    page.getByRole("complementary").getByRole("button", { name: title });

  it("offers Delete, which asks first like the canvas", async () => {
    await openDiagram();
    await unplaceB();

    await userEvent.click(trayRow("Write a synthetic generic"), {
      button: "right",
    });
    await page.getByText("Delete", { exact: true }).click();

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

  it("shows the goal's priority as a filled pill", async () => {
    await openDiagram();
    await unplaceB();

    const pill = trayRow("Write a synthetic generic").getByText("P2", {
      exact: true,
    });
    await expect.element(pill).toBeVisible();
    expect(getComputedStyle(pill.element()).backgroundColor).not.toBe(
      "rgba(0, 0, 0, 0)"
    );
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
        <PlanningTray
          runtime={current}
          folding={createTrayFolding("unfolded-course")}
        />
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

  it("renames a Section from its menu, in place", async () => {
    const store = await openTray();

    await userEvent.click(sectionHeader("Synthetic Section"), {
      button: "right",
    });
    await page.getByRole("menuitem", { name: "Rename Section" }).click();
    const title = page
      .getByRole("complementary")
      .getByRole("textbox", { name: "Section title" });
    await title.fill("Renamed Synthetic Section");
    await userEvent.keyboard("{Enter}");

    expect(sectionTitles(store)).toEqual([
      "Renamed Synthetic Section",
      "Second Synthetic Section",
    ]);
    await expect
      .element(sectionHeader("Renamed Synthetic Section"))
      .toBeInTheDocument();
  });

  it("renames a Section by double-clicking its title, and Escape keeps the old one", async () => {
    const store = await openTray();

    await userEvent.dblClick(sectionHeader("Second Synthetic Section"));
    const title = page
      .getByRole("complementary")
      .getByRole("textbox", { name: "Section title" });
    await title.fill("Discarded");
    await userEvent.keyboard("{Escape}");
    expect(sectionTitles(store).at(-1)).toBe("Second Synthetic Section");

    await userEvent.dblClick(sectionHeader("Second Synthetic Section"));
    await title.fill("Renamed Second Section");
    await userEvent.keyboard("{Enter}");
    expect(sectionTitles(store).at(-1)).toBe("Renamed Second Section");
  });

  it("leaves room at the tray's foot for the floating sidebar button", async () => {
    await openTray();
    const tray = page.getByRole("complementary");
    const frame = tray.element().parentElement;
    if (!frame) throw new Error("no frame");
    Object.assign(frame.style, {
      bottom: "auto",
      height: "160px",
      display: "flex",
    });
    const scroller = tray
      .element()
      .querySelector<HTMLElement>(".overflow-y-auto");
    if (!scroller) throw new Error("no scrolling list");
    scroller.scrollTop = scroller.scrollHeight;
    await nextFrame();

    const foot = tray.getByRole("button", { name: "Add Section" }).element();
    const sidebarButtonClearance = 16 + 48;
    expect(
      scroller.getBoundingClientRect().bottom -
        foot.getBoundingClientRect().bottom
    ).toBeGreaterThanOrEqual(sidebarButtonClearance);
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
