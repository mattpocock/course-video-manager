import { afterEach, describe, expect, it } from "vitest";
import { page, userEvent } from "@vitest/browser/context";
import { createDatabasePlanningStore } from "@/packages/planning-diagram/database-store";
import {
  createDiagramLayoutStore,
  type LayoutWrite,
  type SavedLayoutRow,
} from "@/packages/planning-diagram/diagram-layout-store";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
  type PlanningStore,
} from "@/packages/planning-diagram/store";
import { goalBoxes, lessonBoxes } from "./canvas-facts";
import {
  editor,
  mountPlanningCanvas,
  nextFrame,
  nextId,
  openDiagramOn,
  seed,
} from "./planning-canvas-harness";

mountPlanningCanvas();

const EMPTY_SPOT = { x: 20_000, y: 20_000 };
const CLICK_NEAR_LEFT_EDGE_SO_SUBMENUS_OPEN_RIGHTWARD = { x: 12, y: 240 };

const item = (id: string) => page.getByTestId(`context-menu.${id}`);
const submenu = (id: string) =>
  page.getByTestId(`context-menu-sub.${id}-button`);

const closeMenu = async () => {
  if (!document.querySelector('[data-testid="context-menu"]')) return;
  await userEvent.keyboard("{Escape}");
  await expect
    .poll(() => document.querySelector('[data-testid="context-menu"]'))
    .toBeNull();
};

afterEach(closeMenu);

const rightClickEmptyCanvasAnsweringItsPagePoint = async () => {
  await closeMenu();
  editor.selectNone();
  editor.centerOnPoint(EMPTY_SPOT);
  await nextFrame();
  const canvas = page.getByTestId("canvas");
  await userEvent.click(canvas, {
    button: "right",
    position: CLICK_NEAR_LEFT_EDGE_SO_SUBMENUS_OPEN_RIGHTWARD,
  });
  await expect.element(page.getByTestId("context-menu")).toBeVisible();
  const { x, y } = editor.inputs.getCurrentPagePoint();
  return { x, y };
};

const openOn = async <Store extends PlanningStore>(store: Store) => {
  await openDiagramOn(store);
  return store;
};

const near = (actual: number, expected: number) =>
  Math.abs(actual - expected) < 1;

describe("right-clicking empty canvas", () => {
  it("Add Learning Goal here puts a new goal's box at the clicked point, its title open", async () => {
    const store = await openOn(
      createInMemoryPlanningStore(seed, { newId: nextId })
    );

    const at = await rightClickEmptyCanvasAnsweringItsPagePoint();
    await item("planning-add-goal-here").click();

    const added = store.getState().goals.at(-1);
    expect(added).toMatchObject({ title: "New learning goal", lessonId: null });
    const box = goalBoxes(editor).find((b) => b.props.goalId === added?.id);
    if (!box) throw new Error("no box for the new goal");
    expect(near(box.x, at.x) && near(box.y, at.y)).toBe(true);

    const input = page.getByRole("textbox", { name: "Learning goal title" });
    await expect.element(input).toHaveFocus();
    await userEvent.keyboard("Name a synthetic thing{Enter}");
    expect(store.getState().goals.at(-1)?.title).toBe("Name a synthetic thing");
  });

  it("Add Lesson here lists the Sections, and puts the new Lesson's box at the clicked point, its title open", async () => {
    const store = await openOn(
      createInMemoryPlanningStore(seed, { newId: nextId })
    );

    const at = await rightClickEmptyCanvasAnsweringItsPagePoint();
    await submenu("planning-add-lesson-here").hover();
    await expect
      .element(item("planning-add-lesson-in-section-1"))
      .toHaveTextContent("Synthetic Section");
    await item("planning-add-lesson-in-section-2").click();

    const added = store.getState().lessons.at(-1);
    expect(added).toMatchObject({
      sectionId: "section-2",
      title: "New lesson",
    });
    const box = lessonBoxes(editor).find((b) => b.props.lessonId === added?.id);
    if (!box) throw new Error("no box for the new Lesson");
    expect(near(box.x, at.x) && near(box.y, at.y)).toBe(true);

    const input = page.getByRole("textbox", { name: "Lesson title" });
    await expect.element(input).toHaveFocus();
    await userEvent.keyboard("A synthetic Lesson made here{Enter}");
    expect(store.getState().lessons.at(-1)?.title).toBe(
      "A synthetic Lesson made here"
    );
  });

  it("offers neither while a box is selected", async () => {
    await openOn(createInMemoryPlanningStore(seed, { newId: nextId }));
    await closeMenu();

    await userEvent.click(page.getByText("Read a synthetic annotation"), {
      button: "right",
    });

    await expect.element(item("planning-rename-goal")).toBeVisible();
    await expect
      .element(item("planning-add-goal-here"))
      .not.toBeInTheDocument();
    await expect
      .element(item("planning-add-lesson-here"))
      .not.toBeInTheDocument();
  });

  it("offers neither on a read-only canvas, as on main", async () => {
    await openOn(createInMemoryPlanningStore(seed, { newId: nextId }));
    editor.updateInstanceState({ isReadonly: true });
    try {
      await rightClickEmptyCanvasAnsweringItsPagePoint();

      await expect
        .element(item("planning-add-goal-here"))
        .not.toBeInTheDocument();
      await expect
        .element(submenu("planning-add-lesson-here"))
        .not.toBeInTheDocument();
    } finally {
      await closeMenu();
      editor.updateInstanceState({ isReadonly: false });
    }
  });

  it("with no Sections, offers Add Learning Goal here alone", async () => {
    const empty: PlanningSeed = {
      sections: [],
      lessons: [],
      goals: [],
      dependencies: [],
    };
    await openOn(createInMemoryPlanningStore(empty, { newId: nextId }));

    await rightClickEmptyCanvasAnsweringItsPagePoint();

    await expect.element(item("planning-add-goal-here")).toBeVisible();
    await expect
      .element(submenu("planning-add-lesson-here"))
      .not.toBeInTheDocument();
  });
});

describe("a Lesson box added before the database names the Lesson", () => {
  it("saves its position under the saved Lesson, so a reload draws it there", async () => {
    let answer: (lessonId: string) => void = () => {};
    const store = createDatabasePlanningStore({
      seed,
      newId: nextId,
      database: {
        write: () => Promise.resolve({ ok: true }),
        writeDependency: () => Promise.resolve({ ok: true }),
        writeSection: (write) =>
          write.type === "add-lesson"
            ? new Promise((resolve) => {
                answer = (lessonId) => resolve({ ok: true, lessonId });
              })
            : Promise.resolve({ ok: true }),
      },
      onRefused: () => {},
      onLoopRefused: () => {},
      onFailed: () => {},
      revalidate: () => {},
    });
    const writes: LayoutWrite[] = [];
    const diagramLayout = createDiagramLayoutStore({
      saved: [],
      database: {
        write: (write) => {
          writes.push(write);
          return Promise.resolve();
        },
      },
      onFailed: (error) => {
        throw error;
      },
      delayMs: 0,
    });
    await openDiagramOn(store, { diagramLayout });

    const at = await rightClickEmptyCanvasAnsweringItsPagePoint();
    await submenu("planning-add-lesson-here").hover();
    await item("planning-add-lesson-in-section-1").click();
    await userEvent.keyboard("{Escape}");
    answer("saved-lesson");
    await store.settled();
    await nextFrame();
    diagramLayout.flush();
    await diagramLayout.settled();

    const saved = writes.filter(
      (w) => w.type === "place" && w.id === "saved-lesson"
    );
    expect(saved).toHaveLength(1);
    const [write] = saved;
    if (write?.type !== "place") throw new Error("no place write");
    expect(near(write.spot.x, at.x) && near(write.spot.y, at.y)).toBe(true);

    const reloaded: SavedLayoutRow[] = [
      { kind: "lesson", lineageId: "saved-lesson", ...write.spot },
    ];
    await openDiagramOn(store, {
      diagramLayout: createDiagramLayoutStore({
        saved: reloaded,
        database: { write: () => Promise.resolve() },
        onFailed: () => {},
      }),
    });
    const box = lessonBoxes(editor).find(
      (b) => b.props.lessonId === "saved-lesson"
    );
    expect(box).toMatchObject({ x: write.spot.x, y: write.spot.y });
  });
});
