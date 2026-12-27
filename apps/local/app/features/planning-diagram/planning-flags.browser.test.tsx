import { describe, expect, it } from "vitest";
import { page } from "@vitest/browser/context";
import {
  createInMemoryPlanningStore,
  type InMemoryPlanningStore,
  type PlanningSeed,
  type PlanningState,
} from "@/packages/planning-diagram/store";
import { planningPaletteCommands } from "./planning-palette";
import { createTrayFolding } from "./tray-folding";
import {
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
  sectionId: null,
  title,
  priority: 2,
});

const flagSeed: PlanningSeed = {
  sections: [
    { id: "s1", title: "Synthetic Section" },
    { id: "s2", title: "Second Synthetic Section" },
  ],
  lessons: [
    { id: "l1", sectionId: "s1", title: "First synthetic Lesson" },
    { id: "l2", sectionId: "s1", title: "Second synthetic Lesson" },
    { id: "l3", sectionId: "s2", title: "Third synthetic Lesson" },
  ],
  goals: [
    goal("a", "l1", "Read a synthetic annotation"),
    goal("b", "l2", "Write a synthetic generic"),
    goal("c", "l3", "Infer a synthetic return"),
    goal("free", null, "Narrow a synthetic union"),
  ],
  dependencies: [],
};

const open = async (change: Partial<PlanningState> = {}) => {
  const store = createInMemoryPlanningStore(
    { ...flagSeed, ...change },
    { newId: nextId }
  );
  await openDiagramOn(store);
  return store;
};

const current = () => {
  if (!runtime) throw new Error("no runtime");
  return runtime;
};

const commands = () =>
  planningPaletteCommands(current(), createTrayFolding("flags-course"));

const runCommand = (id: string) => {
  const command = commands().find((c) => c.id === id);
  if (!command) throw new Error(`no "${id}" command`);
  command.run();
};

const elsewhere = (
  store: InMemoryPlanningStore,
  change: (state: PlanningState) => Partial<PlanningState>
) => {
  const { state, deleted } = store.snapshot();
  store.adopt({ state: { ...state, ...change(state) }, deleted });
};

const badgesOn = (goalId: string) => {
  const title = flagSeed.goals.find((g) => g.id === goalId)?.title ?? goalId;
  const box = page.getByText(title).element().closest(".tl-shape");
  if (!box) throw new Error(`no box showing ${title}`);
  return ["Lesson order", "Section order"].filter((label) =>
    [...box.querySelectorAll("span")].some((s) => s.textContent === label)
  );
};

const markedArrows = (kind: string) =>
  document.querySelectorAll(`[data-planning-flag="${kind}"]`).length;

describe("Lesson-order flag", () => {
  it("marks a goal whose prerequisite is in a later Lesson of its Section, and the arrow, until the Lessons are reordered", async () => {
    const store = await open({
      dependencies: [{ prerequisiteId: "b", dependentId: "a" }],
    });

    await expect.poll(() => badgesOn("a")).toEqual(["Lesson order"]);
    expect(badgesOn("b")).toEqual([]);
    expect(markedArrows("lesson-order")).toBe(1);

    elsewhere(store, (state) => ({
      lessons: [state.lessons[1], state.lessons[0], state.lessons[2]].flatMap(
        (l) => (l ? [l] : [])
      ),
    }));

    await expect.poll(() => badgesOn("a")).not.toContain("Lesson order");
    expect(markedArrows("lesson-order")).toBe(0);
  });

  it("clears when the goal moves into its prerequisite's Lesson", async () => {
    const store = await open({
      dependencies: [{ prerequisiteId: "b", dependentId: "a" }],
    });
    await expect.poll(() => badgesOn("a")).toContain("Lesson order");

    elsewhere(store, (state) => ({
      goals: state.goals.map((g) =>
        g.id === "a" ? { ...g, lessonId: "l2" } : g
      ),
    }));

    await expect.poll(() => badgesOn("a")).not.toContain("Lesson order");
  });

  it("follows the arrows: drawing one raises it, deleting it clears it", async () => {
    const store = await open();
    await expect.poll(() => badgesOn("a")).not.toContain("Lesson order");

    store.addDependency({ prerequisiteId: "b", dependentId: "a" });

    await expect.poll(() => badgesOn("a")).toContain("Lesson order");

    store.removeDependency({ prerequisiteId: "b", dependentId: "a" });

    await expect.poll(() => badgesOn("a")).not.toContain("Lesson order");
  });
});

describe("Section-order flag", () => {
  it("marks a goal whose prerequisite is in a later Section's Lesson, apart from the Lesson-order flag, until the Sections are reordered", async () => {
    const store = await open({
      dependencies: [{ prerequisiteId: "c", dependentId: "a" }],
    });

    await expect.poll(() => badgesOn("a")).toEqual(["Section order"]);
    expect(markedArrows("section-order")).toBe(1);
    expect(markedArrows("lesson-order")).toBe(0);

    store.moveSection("s2", "up");

    await expect.poll(() => badgesOn("a")).not.toContain("Section order");
    expect(markedArrows("section-order")).toBe(0);
  });
});

describe("goals with cross-Lesson prerequisites", () => {
  it("offer no Sync Lesson Dependencies or its undo, and mark no Lesson box", async () => {
    await open({
      dependencies: [
        { prerequisiteId: "a", dependentId: "c" },
        { prerequisiteId: "b", dependentId: "a" },
      ],
    });
    runCommand("add-missing-lessons");
    await nextFrame();

    await expect.poll(() => badgesOn("a")).toEqual(["Lesson order"]);
    expect(
      commands().filter((c) => /lesson dependencies/i.test(c.label))
    ).toEqual([]);
    expect(page.getByText("Lesson Dependencies differ").elements()).toEqual([]);
  });
});
