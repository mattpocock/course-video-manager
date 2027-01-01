import { describe, expect, it } from "vitest";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
} from "@/packages/planning-diagram/store";

const seed: PlanningSeed = {
  sections: [
    { id: "s1", title: "Basics" },
    { id: "s2", title: "Advanced" },
  ],
  lessons: [
    { id: "lesson-s1", sectionId: "s1", title: "Reading types" },
    { id: "lesson-s2", sectionId: "s2", title: "Inference" },
  ],
  goals: [
    {
      id: "a",
      lessonId: "lesson-s1",
      sectionId: "s1",
      title: "Read a type",
      priority: 2,
    },
    {
      id: "b",
      lessonId: "lesson-s1",
      sectionId: "s1",
      title: "Write a type",
      priority: 2,
    },
    {
      id: "c",
      lessonId: "lesson-s2",
      sectionId: "s2",
      title: "Infer a type",
      priority: 2,
    },
  ],
  dependencies: [],
};

const makeStore = (overrides: Partial<PlanningSeed> = {}) => {
  let next = 0;
  return createInMemoryPlanningStore(
    { ...seed, ...overrides },
    { newId: () => `new-${++next}` }
  );
};

describe("swapping two goals", () => {
  it("trades their Lessons, their places in the order and every dependency, flipping the one between them", () => {
    const store = makeStore({
      goals: [
        ...seed.goals,
        {
          id: "x",
          lessonId: null,
          sectionId: null,
          title: "Extra",
          priority: 2,
        },
      ],
      dependencies: [
        { prerequisiteId: "x", dependentId: "a" },
        { prerequisiteId: "a", dependentId: "c" },
        { prerequisiteId: "c", dependentId: "b" },
      ],
    });

    const result = store.swapGoals("a", "c");

    expect(result).toEqual({ ok: true });
    const { goals, dependencies } = store.getState();
    expect(
      goals.map((g) => ({
        id: g.id,
        lessonId: g.lessonId,
        sectionId: g.sectionId,
      }))
    ).toEqual([
      { id: "c", lessonId: "lesson-s1", sectionId: "s1" },
      { id: "b", lessonId: "lesson-s1", sectionId: "s1" },
      { id: "a", lessonId: "lesson-s2", sectionId: "s2" },
      { id: "x", lessonId: null, sectionId: null },
    ]);
    expect(dependencies).toEqual([
      { prerequisiteId: "x", dependentId: "c" },
      { prerequisiteId: "c", dependentId: "a" },
      { prerequisiteId: "a", dependentId: "b" },
    ]);
  });

  it("refuses a goal it doesn't have, changing nothing", () => {
    const store = makeStore();
    const before = store.getState();

    expect(store.swapGoals("a", "gone")).toEqual({
      ok: false,
      reason: "missing-goal",
      goalId: "gone",
    });
    expect(store.getState()).toBe(before);
  });

  it("a deleted goal restored after a swap keeps its dependency on the goal now in that place", () => {
    const store = makeStore({
      dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
    });
    const deletedGoal = store.getState().goals.find((g) => g.id === "b");
    if (!deletedGoal) throw new Error("no goal b");
    store.deleteGoal("b");

    store.swapGoals("a", "c");
    store.restoreGoal(deletedGoal);

    expect(store.getState().dependencies).toEqual([
      { prerequisiteId: "c", dependentId: "b" },
    ]);
  });
});
