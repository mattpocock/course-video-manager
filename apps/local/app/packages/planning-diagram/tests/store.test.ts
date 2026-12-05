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
  goals: [
    { id: "a", sectionId: "s1", title: "Read a type" },
    { id: "b", sectionId: "s1", title: "Write a type" },
    { id: "c", sectionId: "s2", title: "Infer a type" },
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

describe("dependencies", () => {
  it("records a prerequisite across Sections", () => {
    const store = makeStore();

    const result = store.addDependency({
      prerequisiteId: "a",
      dependentId: "c",
    });

    expect(result).toEqual({ ok: true });
    expect(store.getState().dependencies).toEqual([
      { prerequisiteId: "a", dependentId: "c" },
    ]);
  });

  it("refuses a dependency that would close a loop, and names the loop", () => {
    const store = makeStore({
      dependencies: [
        { prerequisiteId: "a", dependentId: "b" },
        { prerequisiteId: "b", dependentId: "c" },
      ],
    });

    const result = store.addDependency({
      prerequisiteId: "c",
      dependentId: "a",
    });

    expect(result).toEqual({
      ok: false,
      reason: "cycle",
      loop: ["c", "a", "b", "c"],
    });
    expect(store.getState().dependencies).toHaveLength(2);
  });

  it("refuses a goal as its own prerequisite", () => {
    const store = makeStore();

    expect(
      store.addDependency({ prerequisiteId: "a", dependentId: "a" })
    ).toEqual({
      ok: false,
      reason: "cycle",
      loop: ["a", "a"],
    });
  });

  it("refuses a dependency on a goal it doesn't have", () => {
    const store = makeStore();

    expect(
      store.addDependency({ prerequisiteId: "a", dependentId: "gone" })
    ).toEqual({
      ok: false,
      reason: "missing-goal",
      goalId: "gone",
    });
  });

  it("drops seeded dependencies that would close a loop or name an unknown goal", () => {
    const store = makeStore({
      dependencies: [
        { prerequisiteId: "a", dependentId: "b" },
        { prerequisiteId: "b", dependentId: "a" },
        { prerequisiteId: "a", dependentId: "unknown" },
      ],
    });

    expect(store.getState().dependencies).toEqual([
      { prerequisiteId: "a", dependentId: "b" },
    ]);
  });

  it("stores a dependency only once", () => {
    const store = makeStore();
    store.addDependency({ prerequisiteId: "a", dependentId: "b" });
    store.addDependency({ prerequisiteId: "a", dependentId: "b" });

    expect(store.getState().dependencies).toHaveLength(1);
  });

  it("removes a dependency", () => {
    const store = makeStore({
      dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
    });

    store.removeDependency({ prerequisiteId: "a", dependentId: "b" });

    expect(store.getState().dependencies).toEqual([]);
  });
});

describe("goals", () => {
  it("adds a goal to a Section and renames it", () => {
    const store = makeStore();

    const added = store.addGoal({ sectionId: "s2", title: "Narrow a type" });
    store.renameGoal("new-1", "Narrow a union");

    expect(added).toEqual({
      ok: true,
      goal: { id: "new-1", sectionId: "s2", title: "Narrow a type" },
    });
    expect(store.getState().goals.at(-1)).toEqual({
      id: "new-1",
      sectionId: "s2",
      title: "Narrow a union",
    });
  });

  it("refuses a goal in a Section it doesn't have", () => {
    const store = makeStore();

    expect(store.addGoal({ sectionId: "nope", title: "x" })).toEqual({
      ok: false,
      reason: "missing-section",
      sectionId: "nope",
    });
  });

  it("deleting a goal deletes its dependencies, and restoring brings the goal back as it was", () => {
    const store = makeStore({
      dependencies: [
        { prerequisiteId: "a", dependentId: "b" },
        { prerequisiteId: "b", dependentId: "c" },
      ],
    });

    store.deleteGoal("b");
    const afterDelete = store.getState();
    store.restoreGoal({ id: "b", sectionId: "s2", title: "stale copy" });

    expect(afterDelete.goals.map((g) => g.id)).toEqual(["a", "c"]);
    expect(afterDelete.dependencies).toEqual([]);
    expect(store.getState().goals).toContainEqual({
      id: "b",
      sectionId: "s1",
      title: "Write a type",
    });
  });

  it("restoring a goal brings back every dependency it had when deleted, drawn or not", () => {
    const store = makeStore({
      dependencies: [
        { prerequisiteId: "a", dependentId: "b" },
        { prerequisiteId: "b", dependentId: "c" },
      ],
    });
    store.deleteGoal("b");

    const result = store.restoreGoal({ id: "b", sectionId: "s1", title: "x" });

    expect(result).toEqual({ ok: true, refusedLoops: [] });
    expect(store.getState().dependencies).toEqual([
      { prerequisiteId: "a", dependentId: "b" },
      { prerequisiteId: "b", dependentId: "c" },
    ]);
  });

  it("restoring skips a recorded dependency whose other goal is gone", () => {
    const store = makeStore({
      dependencies: [
        { prerequisiteId: "a", dependentId: "b" },
        { prerequisiteId: "b", dependentId: "c" },
      ],
    });
    store.deleteGoal("b");
    store.deleteGoal("c");

    store.restoreGoal({ id: "b", sectionId: "s1", title: "x" });

    expect(store.getState().dependencies).toEqual([
      { prerequisiteId: "a", dependentId: "b" },
    ]);
  });

  it("restoring refuses a recorded dependency that would close a loop now, and names the loop", () => {
    const store = makeStore({
      dependencies: [
        { prerequisiteId: "a", dependentId: "b" },
        { prerequisiteId: "b", dependentId: "c" },
      ],
    });
    store.deleteGoal("b");
    store.addDependency({ prerequisiteId: "c", dependentId: "a" });

    const result = store.restoreGoal({ id: "b", sectionId: "s1", title: "x" });

    expect(result).toEqual({ ok: true, refusedLoops: [["b", "c", "a", "b"]] });
    expect(store.getState().dependencies).toEqual([
      { prerequisiteId: "c", dependentId: "a" },
      { prerequisiteId: "a", dependentId: "b" },
    ]);
  });

  it("restoring the same goal after a second delete uses the newest record", () => {
    const store = makeStore({
      dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
    });
    store.deleteGoal("b");
    store.restoreGoal({ id: "b", sectionId: "s1", title: "x" });
    store.removeDependency({ prerequisiteId: "a", dependentId: "b" });
    store.deleteGoal("b");

    store.restoreGoal({ id: "b", sectionId: "s1", title: "x" });

    expect(store.getState().dependencies).toEqual([]);
  });

  it("restores a goal it never had from the fallback", () => {
    const store = makeStore();

    store.restoreGoal({ id: "z", sectionId: "s1", title: "From the canvas" });

    expect(store.getState().goals).toContainEqual({
      id: "z",
      sectionId: "s1",
      title: "From the canvas",
    });
  });

  it("refuses to rename a goal that has been deleted", () => {
    const store = makeStore();
    store.deleteGoal("a");

    expect(store.renameGoal("a", "x")).toEqual({
      ok: false,
      reason: "missing-goal",
      goalId: "a",
    });
  });
});

describe("subscribers", () => {
  it("hear every change, and nothing once unsubscribed", () => {
    const store = makeStore();
    let heard = 0;
    const unsubscribe = store.subscribe(() => heard++);

    store.renameGoal("a", "x");
    store.addDependency({ prerequisiteId: "a", dependentId: "b" });
    unsubscribe();
    store.renameGoal("a", "y");

    expect(heard).toBe(2);
  });
});
