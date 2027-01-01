import { describe, expect, it } from "vitest";
import { page, userEvent } from "@vitest/browser/context";
import {
  createDatabasePlanningStore,
  type GoalDatabase,
} from "@/packages/planning-diagram/database-store";
import type {
  PlanningSeed,
  PlanningState,
} from "@/packages/planning-diagram/store";
import { lessonBoxes } from "./canvas-facts";
import { planningPaletteCommands } from "./planning-palette";
import { createTrayFolding } from "./tray-folding";
import {
  boxOf,
  cameraSettled,
  editor,
  mountPlanningCanvas,
  nextFrame,
  nextId,
  openDiagramOn,
  runtime,
} from "./planning-canvas-harness";

mountPlanningCanvas();

const goal = (id: string, lessonId: string | null, title: string) => ({
  id,
  lessonId,
  sectionId: lessonId === null ? null : "section-1",
  title,
  priority: 2,
});

const prioritySeed: PlanningSeed = {
  sections: [{ id: "section-1", title: "Synthetic Section" }],
  lessons: [
    {
      id: "lesson-1",
      sectionId: "section-1",
      title: "First Synthetic Lesson",
      priority: 3,
    },
    {
      id: "lesson-2",
      sectionId: "section-1",
      title: "Second Synthetic Lesson",
      priority: 3,
    },
  ],
  goals: [
    goal("a", "lesson-1", "Read a synthetic annotation"),
    goal("b", "lesson-1", "Write a synthetic generic"),
    goal("c", null, "Infer a synthetic return"),
  ],
  dependencies: [],
};

function databaseKeepingPriorities(seed: PlanningSeed) {
  let state: PlanningState = structuredClone(seed);
  const database: GoalDatabase = {
    write: (write) => {
      if (write.type === "set-priority") {
        state = {
          ...state,
          goals: state.goals.map((g) =>
            g.id === write.goalId ? { ...g, priority: write.priority } : g
          ),
        };
      }
      return Promise.resolve({ ok: true });
    },
    writeSection: (write) => {
      if (write.type === "set-lesson-priority") {
        state = {
          ...state,
          lessons: state.lessons.map((l) =>
            l.id === write.lessonId ? { ...l, priority: write.priority } : l
          ),
        };
      }
      return Promise.resolve({ ok: true });
    },
    writeDependency: () => Promise.resolve({ ok: true }),
  };
  return { database, read: () => structuredClone(state) };
}

const openOn = async (seed: PlanningSeed, database: GoalDatabase) => {
  const store = createDatabasePlanningStore({
    seed,
    newId: nextId,
    database,
    onRefused: () => {},
    onLoopRefused: () => {},
    onFailed: () => {},
    revalidate: () => {},
  });
  await openDiagramOn(store);
  const current = runtime;
  if (!current) throw new Error("no runtime");
  planningPaletteCommands(current, createTrayFolding("lesson-priority-course"))
    .find((c) => c.id === "add-missing-lessons")
    ?.run();
  await nextFrame();
  await cameraSettled();
  return store;
};

const lessonBoxOf = (lessonId: string) => {
  const box = lessonBoxes(editor).find((b) => b.props.lessonId === lessonId);
  if (!box) throw new Error(`no box for ${lessonId}`);
  return box;
};

const lessonPill = (title: string, priority: number) =>
  page.getByRole("group", { name: title }).getByText(`P${priority}`, {
    exact: true,
  });

const openPriorityMenu = async () => {
  await userEvent.click(page.getByText("Read a synthetic annotation"), {
    button: "right",
  });
  await page.getByText("Priority", { exact: true }).hover();
};

const priorityItem = (priority: number) =>
  page.getByRole("menuitemcheckbox").filter({ hasText: `P${priority}` });

describe("Priority on a mixed selection of Lessons and goals", () => {
  it("sets the priority on every selected goal-less Lesson and goal, kept after a reload", async () => {
    const { database, read } = databaseKeepingPriorities(prioritySeed);
    const store = await openOn(prioritySeed, database);
    editor.select(lessonBoxOf("lesson-2").id, boxOf("c").id);

    await openPriorityMenu();
    await priorityItem(1).click();
    await store.settled();

    const reloaded = await openOn(read(), database);
    const state = reloaded.getState();
    expect(state.lessons.map((l) => [l.id, l.priority])).toEqual([
      ["lesson-1", 3],
      ["lesson-2", 1],
    ]);
    expect(state.goals.map((g) => [g.id, g.priority])).toEqual([
      ["a", 2],
      ["b", 2],
      ["c", 1],
    ]);
    await expect.element(lessonPill("First Synthetic Lesson", 2)).toBeVisible();
    await expect
      .element(lessonPill("Second Synthetic Lesson", 1))
      .toBeVisible();
  });

  it("leaves a Lesson with goals alone: its goals set its priority", async () => {
    const { database } = databaseKeepingPriorities(prioritySeed);
    const store = await openOn(prioritySeed, database);
    editor.select(lessonBoxOf("lesson-1").id, boxOf("c").id);

    await openPriorityMenu();
    await priorityItem(1).click();
    await store.settled();

    const state = store.getState();
    expect(state.lessons.find((l) => l.id === "lesson-1")?.priority).toBe(3);
    expect(state.goals.find((g) => g.id === "c")?.priority).toBe(1);
    await expect.element(lessonPill("First Synthetic Lesson", 2)).toBeVisible();
  });

  it("offers no Priority on a Lesson box with goals alone", async () => {
    const { database } = databaseKeepingPriorities(prioritySeed);
    await openOn(prioritySeed, database);
    editor.select(lessonBoxOf("lesson-1").id);

    await userEvent.click(page.getByText("First Synthetic Lesson"), {
      button: "right",
    });

    await expect
      .element(page.getByRole("menuitem").first())
      .toBeInTheDocument();
    await expect
      .element(page.getByText("Priority", { exact: true }))
      .not.toBeInTheDocument();
  });

  it("checks the shared priority when every settable item agrees, and none when they differ", async () => {
    const { database } = databaseKeepingPriorities(prioritySeed);
    await openOn(prioritySeed, database);

    editor.select(lessonBoxOf("lesson-1").id, boxOf("a").id);
    await openPriorityMenu();
    await expect
      .element(priorityItem(2))
      .toHaveAttribute("aria-checked", "true");
    await userEvent.keyboard("{Escape}");
    editor.menus.clearOpenMenus();

    editor.select(lessonBoxOf("lesson-2").id, boxOf("a").id);
    await openPriorityMenu();
    for (const priority of [1, 2, 3]) {
      await expect
        .element(priorityItem(priority))
        .toHaveAttribute("aria-checked", "false");
    }
  });

  it("undoes the Lessons' priorities along with the goals', and redoes them", async () => {
    const { database } = databaseKeepingPriorities(prioritySeed);
    const store = await openOn(prioritySeed, database);
    const priorities = () => [
      ...store.getState().lessons.map((l) => [l.id, l.priority]),
      ...store.getState().goals.map((g) => [g.id, g.priority]),
    ];
    const before = priorities();

    runtime?.setPriority(
      [lessonBoxOf("lesson-1").id, lessonBoxOf("lesson-2").id, boxOf("c").id],
      1
    );
    const after = priorities();
    expect(after).toEqual([
      ["lesson-1", 3],
      ["lesson-2", 1],
      ["a", 2],
      ["b", 2],
      ["c", 1],
    ]);

    runtime?.replay(() => editor.undo());
    await nextFrame();
    expect(priorities()).toEqual(before);

    runtime?.replay(() => editor.redo());
    await nextFrame();
    expect(priorities()).toEqual(after);
  });

  it("offers Priority on a goal-less Lesson box alone", async () => {
    const { database } = databaseKeepingPriorities(prioritySeed);
    const store = await openOn(prioritySeed, database);
    editor.select(lessonBoxOf("lesson-2").id);

    await userEvent.click(page.getByText("Second Synthetic Lesson"), {
      button: "right",
    });
    await page.getByText("Priority", { exact: true }).hover();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(priorityItem(1)).toHaveFocus();
    await userEvent.keyboard("{Enter}");

    expect(
      store.getState().lessons.find((l) => l.id === "lesson-2")?.priority
    ).toBe(1);
  });

  it("offers only P1 to P3 once a Lesson is selected, even beside a goal at P5", async () => {
    const { database } = databaseKeepingPriorities(prioritySeed);
    const store = await openOn(prioritySeed, database);
    store.setGoalPriority("c", 5);
    await nextFrame();
    editor.select(lessonBoxOf("lesson-2").id, boxOf("c").id);

    await openPriorityMenu();

    await expect.element(priorityItem(3)).toBeVisible();
    await expect.element(priorityItem(5)).not.toBeInTheDocument();
  });
});

describe("a Lesson box's priority", () => {
  it("shows as a filled pill, coloured by its priority", async () => {
    const { database } = databaseKeepingPriorities(prioritySeed);
    await openOn(prioritySeed, database);

    const p2 = lessonPill("First Synthetic Lesson", 2);
    const p3 = lessonPill("Second Synthetic Lesson", 3);
    await expect.element(p2).toBeVisible();
    await expect.element(p3).toBeVisible();
    const fill = (pill: typeof p2) =>
      getComputedStyle(pill.element()).backgroundColor;
    expect(fill(p2)).not.toBe("rgba(0, 0, 0, 0)");
    expect(fill(p3)).not.toBe("rgba(0, 0, 0, 0)");
    expect(fill(p2)).not.toBe(fill(p3));
  });

  it("is its most important goal's, following its goals' priorities and membership", async () => {
    const { database } = databaseKeepingPriorities(prioritySeed);
    const store = await openOn(prioritySeed, database);
    await expect.element(lessonPill("First Synthetic Lesson", 2)).toBeVisible();

    store.setGoalPriority("b", 1);
    await expect.element(lessonPill("First Synthetic Lesson", 1)).toBeVisible();

    store.setGoalLesson("a", null);
    store.setGoalLesson("b", null);
    await expect.element(lessonPill("First Synthetic Lesson", 3)).toBeVisible();

    store.setGoalLesson("c", "lesson-2");
    await expect
      .element(lessonPill("Second Synthetic Lesson", 2))
      .toBeVisible();
  });
});
