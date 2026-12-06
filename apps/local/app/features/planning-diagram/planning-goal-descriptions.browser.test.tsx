import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react/pure";
import { page, userEvent } from "@vitest/browser/context";
import { getArrowInfo } from "tldraw";
import { removeStoredByPrefix } from "@/hooks/use-local-storage";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
  type PlanningStore,
} from "@/packages/planning-diagram/store";
import { arrowDependency } from "./canvas-facts";
import { createDescriptionVisibility } from "./goal-descriptions";
import { GOAL_BOX_HEIGHT } from "./learning-goal-shape-type";
import {
  boxOf,
  centreOf,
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
import { planningPaletteCommands } from "./planning-palette";
import { PlanningTray } from "./planning-tray";
import { createTrayFolding } from "./tray-folding";

mountPlanningCanvas();

const LONG =
  "A synthetic description long enough to wrap over several lines of its box, so the box has to grow to show every word of it, right down to this last one.";

const described: PlanningSeed = {
  ...seed,
  goals: seed.goals.map((goal) =>
    goal.id === "a" ? { ...goal, description: LONG } : goal
  ),
};

const COURSE = "descriptions-course";

const openDescribed = (courseId = COURSE) =>
  openDiagramOn(createInMemoryPlanningStore(described, { newId: nextId }), {
    descriptions: createDescriptionVisibility(courseId),
  });

const goalOf = (store: PlanningStore, goalId: string) =>
  store.getState().goals.find((goal) => goal.id === goalId);

const boxElement = (title: string) => {
  const element = page.getByText(title).element().closest(".tl-shape");
  if (!element) throw new Error(`no box showing ${title}`);
  return element;
};

const grownBox = async (goalId: string) => {
  await expect
    .poll(() => boxOf(goalId).props.h)
    .toBeGreaterThan(GOAL_BOX_HEIGHT + 20);
  return boxOf(goalId);
};

afterEach(() => {
  removeStoredByPrefix([`planning-diagram:${COURSE}:`]);
});

describe("a goal's description on its box", () => {
  it("shows under the title, and the box grows to fit every word", async () => {
    await openDescribed();

    await expect.element(page.getByText(LONG)).toBeVisible();
    await grownBox("a");
    await nextFrame();
    const text = page.getByText(LONG).element().getBoundingClientRect();
    const box = boxElement(
      "Read a synthetic annotation"
    ).getBoundingClientRect();
    expect(text.bottom).toBeLessThanOrEqual(box.bottom);
  });

  it("shows nothing for an empty description", async () => {
    await openDescribed();
    await grownBox("a");

    expect(boxOf("b").props.h).toBe(GOAL_BOX_HEIGHT);
    expect(boxElement("Write a synthetic generic").textContent).toBe(
      "Synthetic SectionP2Write a synthetic generic"
    );
  });
});

describe("placing boxes grown by their descriptions", () => {
  const overlaps = (one: string, other: string) => {
    const a = editor.getShapePageBounds(boxOf(one).id);
    const b = editor.getShapePageBounds(boxOf(other).id);
    if (!a || !b) throw new Error("no bounds");
    return a.collides(b);
  };

  it("Place all stacks them by their grown heights", async () => {
    await openDescribed();
    runtime?.unplace([boxOf("a").id, boxOf("b").id, boxOf("c").id]);
    await nextFrame();

    runtime?.placeMissingGoals();
    await grownBox("a");

    await expect.poll(() => overlaps("a", "b")).toBe(false);
    expect(overlaps("b", "c")).toBe(false);
  });
});

describe("arrows on a box grown by its description", () => {
  it("keep their dependency and end at the grown box's edge", async () => {
    await openDescribed();
    const a = await grownBox("a");
    await nextFrame();

    const arrow = editor
      .getCurrentPageShapes()
      .find((shape) => shape.type === "arrow");
    if (!arrow) throw new Error("no arrow");
    expect(arrowDependency(editor, arrow.id)).toEqual({
      prerequisiteId: "a",
      dependentId: "b",
    });
    const info = getArrowInfo(editor, arrow.id);
    if (!info) throw new Error("no arrow info");
    const start = editor
      .getShapePageTransform(arrow.id)
      .applyToPoint(info.start.point);
    const bounds = editor.getShapePageBounds(a.id);
    if (!bounds) throw new Error("no bounds");
    expect(start.x).toBeCloseTo(bounds.maxX, -1);
    expect(start.y).toBeGreaterThanOrEqual(bounds.minY);
    expect(start.y).toBeLessThanOrEqual(bounds.maxY);
  });

  it("bind when dropped on the part the box grew into", async () => {
    const store = await openDescribed();
    const a = await grownBox("a");
    await nextFrame();
    const bounds = editor.getShapePageBounds(a.id);
    if (!bounds) throw new Error("no bounds");
    const grownPart = {
      x: bounds.center.x,
      y: bounds.minY + GOAL_BOX_HEIGHT + 12,
    };
    expect(grownPart.y).toBeLessThan(bounds.maxY - 4);

    const from = centreOf(boxOf("c").id);
    editor.setCurrentTool("arrow");
    pointer("pointer_down", from);
    pointer("pointer_move", { x: (from.x + grownPart.x) / 2, y: from.y + 40 });
    pointer("pointer_move", grownPart);
    pointer("pointer_up", grownPart);
    await nextFrame();
    await nextFrame();

    expect(loops).toEqual([]);
    expect(store.getState().dependencies).toContainEqual({
      prerequisiteId: "c",
      dependentId: "a",
    });
  });
});

describe("Edit Description… on a box", () => {
  const editDescription = async (title: string) => {
    await userEvent.click(page.getByText(title), { button: "right" });
    await page.getByText("Edit Description…").click();
    const input = page.getByRole("textbox", {
      name: "Learning goal description",
    });
    await expect.element(input).toHaveFocus();
    return input;
  };

  it("edits it in place over several lines, and ⌘/Ctrl+Enter saves", async () => {
    const store = await openDescribed();

    const input = await editDescription("Write a synthetic generic");
    await expect.element(input).toHaveValue("");
    await userEvent.keyboard("First line{Enter}second line");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");

    expect(goalOf(store, "b")?.description).toBe("First line\nsecond line");
    await expect
      .element(page.getByRole("textbox", { name: "Learning goal description" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByText(/^First line/)).toBeVisible();
  });

  it("starts from the description it has, and clicking away saves", async () => {
    const store = await openDescribed();

    const input = await editDescription("Read a synthetic annotation");
    await expect.element(input).toHaveValue(LONG);
    await input.fill("A shorter synthetic description");
    await userEvent.click(page.getByText("Infer a synthetic return"));

    expect(goalOf(store, "a")?.description).toBe(
      "A shorter synthetic description"
    );
  });

  it("Escape cancels, and an unchanged description writes nothing", async () => {
    const store = await openDescribed();
    const writes = vi.spyOn(store, "setGoalDescription");

    await editDescription("Read a synthetic annotation");
    await userEvent.keyboard("{Control>}a{/Control}Cancelled{Escape}");
    expect(goalOf(store, "a")?.description).toBe(LONG);
    await expect.element(page.getByText(LONG)).toBeVisible();

    await editDescription("Read a synthetic annotation");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(writes).not.toHaveBeenCalled();
  });

  it("leaves double-click editing the title", async () => {
    await openDescribed();

    await userEvent.dblClick(page.getByText("Write a synthetic generic"));

    await expect
      .element(page.getByRole("textbox", { name: "Learning goal title" }))
      .toHaveFocus();
    await expect
      .element(page.getByRole("textbox", { name: "Learning goal description" }))
      .not.toBeInTheDocument();
    editor.setEditingShape(null);
  });
});

describe("Show and Hide descriptions", () => {
  const command = (label: string) => {
    const current = runtime;
    if (!current) throw new Error("no runtime");
    const found = planningPaletteCommands(
      editor,
      current,
      createTrayFolding(COURSE)
    ).find((c) => c.label === label);
    if (!found) throw new Error(`no command ${label}`);
    return found;
  };

  it("hides every description and shrinks the boxes back, then shows them", async () => {
    await openDescribed();
    await grownBox("a");

    command("Hide descriptions").run();

    await expect.element(page.getByText(LONG)).not.toBeInTheDocument();
    await expect.poll(() => boxOf("a").props.h).toBe(GOAL_BOX_HEIGHT);

    command("Show descriptions").run();

    await expect.element(page.getByText(LONG)).toBeVisible();
    await grownBox("a");
  });

  it("remembers the choice in this browser, for the Course alone", async () => {
    await openDescribed();
    command("Hide descriptions").run();

    await openDescribed();
    await nextFrame();
    expect(page.getByText(LONG).elements()).toEqual([]);
    command("Show descriptions");

    await openDescribed("another-descriptions-course");
    await expect.element(page.getByText(LONG)).toBeVisible();
    command("Hide descriptions");
  });
});

describe("Edit Description… on an unplaced goal", () => {
  let tray: { unmount: () => void } | null = null;
  afterEach(() => {
    tray?.unmount();
    tray = null;
  });

  it("edits it in place in the tray, writing it through", async () => {
    const store = await openDescribed();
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
    const inTray = page.getByRole("complementary");

    await userEvent.click(
      inTray.getByRole("button", { name: "Write a synthetic generic" }),
      { button: "right" }
    );
    await page.getByText("Edit Description…").click();
    const input = inTray.getByRole("textbox", {
      name: "Learning goal description",
    });
    await expect.element(input).toHaveFocus();
    await userEvent.keyboard("A tray-written description");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");

    expect(goalOf(store, "b")?.description).toBe("A tray-written description");
    await expect.element(input).not.toBeInTheDocument();
  });
});
