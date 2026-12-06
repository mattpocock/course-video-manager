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
  it("adds a goal with no Lesson, so no Section, and renames it", () => {
    const store = makeStore();

    const added = store.addGoal({ title: "Narrow a type" });
    store.renameGoal("new-1", "Narrow a union");

    expect(added).toEqual({
      ok: true,
      goal: {
        id: "new-1",
        lessonId: null,
        sectionId: null,
        title: "Narrow a type",
        description: "",
        priority: 2,
      },
    });
    expect(store.getState().goals.at(-1)).toEqual({
      id: "new-1",
      lessonId: null,
      sectionId: null,
      title: "Narrow a union",
      description: "",
      priority: 2,
    });
  });

  it("restores a Lesson-less goal it never had from the fallback", () => {
    const store = makeStore();

    expect(
      store.restoreGoal({
        id: "z",
        lessonId: null,
        sectionId: null,
        title: "Free",
        priority: 2,
      })
    ).toEqual({ ok: true, refusedLoops: [] });

    expect(store.getState().goals.at(-1)?.lessonId).toBeNull();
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
    store.restoreGoal({
      id: "b",
      lessonId: "lesson-s2",
      sectionId: "s2",
      title: "stale copy",
      priority: 2,
    });

    expect(afterDelete.goals.map((g) => g.id)).toEqual(["a", "c"]);
    expect(afterDelete.dependencies).toEqual([]);
    expect(store.getState().goals).toContainEqual({
      id: "b",
      lessonId: "lesson-s1",
      sectionId: "s1",
      title: "Write a type",
      priority: 2,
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

    const result = store.restoreGoal({
      id: "b",
      lessonId: "lesson-s1",
      sectionId: "s1",
      title: "x",
      priority: 2,
    });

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

    store.restoreGoal({
      id: "b",
      lessonId: "lesson-s1",
      sectionId: "s1",
      title: "x",
      priority: 2,
    });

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

    const result = store.restoreGoal({
      id: "b",
      lessonId: "lesson-s1",
      sectionId: "s1",
      title: "x",
      priority: 2,
    });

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
    store.restoreGoal({
      id: "b",
      lessonId: "lesson-s1",
      sectionId: "s1",
      title: "x",
      priority: 2,
    });
    store.removeDependency({ prerequisiteId: "a", dependentId: "b" });
    store.deleteGoal("b");

    store.restoreGoal({
      id: "b",
      lessonId: "lesson-s1",
      sectionId: "s1",
      title: "x",
      priority: 2,
    });

    expect(store.getState().dependencies).toEqual([]);
  });

  it("restores a goal it never had from the fallback", () => {
    const store = makeStore();

    store.restoreGoal({
      id: "z",
      lessonId: "lesson-s1",
      sectionId: "s1",
      title: "From the canvas",
      priority: 2,
    });

    expect(store.getState().goals).toContainEqual({
      id: "z",
      lessonId: "lesson-s1",
      sectionId: "s1",
      title: "From the canvas",
      priority: 2,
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

describe("a goal's priority", () => {
  it("is set, and a new goal starts at 2", () => {
    const store = makeStore();

    expect(store.setGoalPriority("a", 1)).toEqual({ ok: true });
    const added = store.addGoal({ title: "New" });

    expect(store.getState().goals.find((g) => g.id === "a")?.priority).toBe(1);
    expect(added.ok && added.goal.priority).toBe(2);
  });

  it("refuses a goal that has been deleted", () => {
    const store = makeStore();
    store.deleteGoal("a");

    expect(store.setGoalPriority("a", 1)).toEqual({
      ok: false,
      reason: "missing-goal",
      goalId: "a",
    });
  });
});

describe("a goal's description", () => {
  it("is set and cleared, and a new goal starts with none", () => {
    const store = makeStore();

    expect(store.setGoalDescription("a", "Two lines\nof meaning")).toEqual({
      ok: true,
    });
    expect(store.getState().goals.find((g) => g.id === "a")?.description).toBe(
      "Two lines\nof meaning"
    );
    store.setGoalDescription("a", "");
    expect(store.getState().goals.find((g) => g.id === "a")?.description).toBe(
      ""
    );
    const added = store.addGoal({ title: "New" });
    expect(added.ok && added.goal.description).toBe("");
  });

  it("refuses a goal that has been deleted", () => {
    const store = makeStore();
    store.deleteGoal("a");

    expect(store.setGoalDescription("a", "x")).toEqual({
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

describe("Lessons", () => {
  it("renames a Lesson", () => {
    const store = makeStore();

    expect(store.renameLesson("lesson-s2", "Inferring types")).toEqual({
      ok: true,
    });

    expect(store.getState().lessons).toEqual([
      { id: "lesson-s1", sectionId: "s1", title: "Reading types" },
      { id: "lesson-s2", sectionId: "s2", title: "Inferring types" },
    ]);
  });

  it("adds a Lesson at the end of its Section, with no goals", () => {
    const store = makeStore();

    const result = store.addLesson({ sectionId: "s1", title: "Writing types" });

    expect(result).toEqual({
      ok: true,
      lesson: { id: "new-1", sectionId: "s1", title: "Writing types" },
    });
    expect(
      store
        .getState()
        .lessons.filter((l) => l.sectionId === "s1")
        .map((l) => l.title)
    ).toEqual(["Reading types", "Writing types"]);
    expect(store.getState().goals.map((g) => g.lessonId)).toEqual([
      "lesson-s1",
      "lesson-s1",
      "lesson-s2",
    ]);
  });

  it("refuses to add a Lesson to a Section it doesn't have", () => {
    const store = makeStore();

    expect(store.addLesson({ sectionId: "gone", title: "Lost" })).toEqual({
      ok: false,
      reason: "missing-section",
      sectionId: "gone",
    });
    expect(store.getState().lessons).toHaveLength(2);
  });

  it("refuses to rename a Lesson it doesn't have", () => {
    const store = makeStore();

    expect(store.renameLesson("gone", "Inferring types")).toEqual({
      ok: false,
      reason: "missing-lesson",
      lessonId: "gone",
    });
  });

  it("sets a Lesson's Lesson Dependencies", () => {
    const store = makeStore();

    expect(store.setLessonDependencies("lesson-s2", ["lesson-s1"])).toEqual({
      ok: true,
    });

    expect(store.getState().lessons).toEqual([
      { id: "lesson-s1", sectionId: "s1", title: "Reading types" },
      {
        id: "lesson-s2",
        sectionId: "s2",
        title: "Inference",
        dependencies: ["lesson-s1"],
      },
    ]);
  });

  it("refuses to set the Lesson Dependencies of a Lesson it doesn't have", () => {
    const store = makeStore();

    expect(store.setLessonDependencies("gone", [])).toEqual({
      ok: false,
      reason: "missing-lesson",
      lessonId: "gone",
    });
  });

  it("sets a Lesson's priority", () => {
    const store = makeStore();

    expect(store.setLessonPriority("lesson-s2", 1)).toEqual({ ok: true });

    expect(store.getState().lessons).toEqual([
      { id: "lesson-s1", sectionId: "s1", title: "Reading types" },
      { id: "lesson-s2", sectionId: "s2", title: "Inference", priority: 1 },
    ]);
  });

  it("refuses to set the priority of a Lesson it doesn't have", () => {
    const store = makeStore();

    expect(store.setLessonPriority("gone", 1)).toEqual({
      ok: false,
      reason: "missing-lesson",
      lessonId: "gone",
    });
  });
});

describe("deleting a Lesson", () => {
  it("deletes the Lesson and frees its goals, leaving them in no Lesson and no Section", () => {
    const store = makeStore();

    expect(store.deleteLesson("lesson-s1")).toEqual({ ok: true });

    expect(store.getState().lessons.map((l) => l.id)).toEqual(["lesson-s2"]);
    expect(
      store.getState().goals.map((g) => [g.id, g.lessonId, g.sectionId])
    ).toEqual([
      ["a", null, null],
      ["b", null, null],
      ["c", "lesson-s2", "s2"],
    ]);
  });

  it("refuses to delete a Lesson it doesn't have", () => {
    const store = makeStore();

    expect(store.deleteLesson("gone")).toEqual({
      ok: false,
      reason: "missing-lesson",
      lessonId: "gone",
    });
    expect(store.getState().lessons).toHaveLength(2);
  });
});

describe("a Lesson's place", () => {
  const lessons = [
    { id: "l1", sectionId: "s1", title: "One" },
    { id: "m1", sectionId: "s2", title: "Elsewhere" },
    { id: "l2", sectionId: "s1", title: "Two" },
    { id: "l3", sectionId: "s1", title: "Three" },
  ];
  const goals = [
    { id: "a", lessonId: "l2", sectionId: "s1", title: "Read", priority: 2 },
    { id: "b", lessonId: "l1", sectionId: "s1", title: "Write", priority: 2 },
  ];
  const order = (store: ReturnType<typeof makeStore>, sectionId: string) =>
    store
      .getState()
      .lessons.filter((l) => l.sectionId === sectionId)
      .map((l) => l.id);

  it("moves a Lesson up and down past its neighbour in its Section", () => {
    const store = makeStore({ lessons, goals });

    expect(store.moveLesson("l3", "up")).toEqual({ ok: true });
    expect(order(store, "s1")).toEqual(["l1", "l3", "l2"]);

    expect(store.moveLesson("l1", "down")).toEqual({ ok: true });
    expect(order(store, "s1")).toEqual(["l3", "l1", "l2"]);
    expect(order(store, "s2")).toEqual(["m1"]);
    expect(store.getState().goals).toEqual(goals);
  });

  it("leaves the order alone moving the first Lesson up or the last down", () => {
    const store = makeStore({ lessons, goals });
    let changes = 0;
    store.subscribe(() => changes++);

    expect(store.moveLesson("l1", "up")).toEqual({ ok: true });
    expect(store.moveLesson("l3", "down")).toEqual({ ok: true });

    expect(order(store, "s1")).toEqual(["l1", "l2", "l3"]);
    expect(changes).toBe(0);
  });

  it("moves a Lesson to the end of another Section, and its goals with it", () => {
    const store = makeStore({ lessons, goals });

    expect(store.moveLessonToSection("l2", "s2")).toEqual({ ok: true });

    expect(order(store, "s1")).toEqual(["l1", "l3"]);
    expect(order(store, "s2")).toEqual(["m1", "l2"]);
    expect(store.getState().goals).toEqual([
      { ...goals[0], sectionId: "s2" },
      goals[1],
    ]);
  });

  it("leaves a Lesson alone moving it to its own Section", () => {
    const store = makeStore({ lessons, goals });
    let changes = 0;
    store.subscribe(() => changes++);

    expect(store.moveLessonToSection("l1", "s1")).toEqual({ ok: true });

    expect(order(store, "s1")).toEqual(["l1", "l2", "l3"]);
    expect(changes).toBe(0);
  });

  it("refuses to move a Lesson it doesn't have, or to a Section it doesn't have", () => {
    const store = makeStore({ lessons, goals });

    expect(store.moveLesson("gone", "up")).toEqual({
      ok: false,
      reason: "missing-lesson",
      lessonId: "gone",
    });
    expect(store.moveLessonToSection("gone", "s2")).toEqual({
      ok: false,
      reason: "missing-lesson",
      lessonId: "gone",
    });
    expect(store.moveLessonToSection("l1", "gone")).toEqual({
      ok: false,
      reason: "missing-section",
      sectionId: "gone",
    });
    expect(store.getState().lessons).toEqual(lessons);
  });
});

describe("a goal's Lesson", () => {
  it("puts a goal in a Lesson, taking that Lesson's Section", () => {
    const store = makeStore();

    expect(store.setGoalLesson("a", "lesson-s2")).toEqual({ ok: true });

    expect(store.getState().goals.find((g) => g.id === "a")).toMatchObject({
      lessonId: "lesson-s2",
      sectionId: "s2",
    });
  });

  it("takes a goal out of every Lesson, leaving it in no Section", () => {
    const store = makeStore();

    expect(store.setGoalLesson("a", null)).toEqual({ ok: true });

    expect(store.getState().goals.find((g) => g.id === "a")).toMatchObject({
      lessonId: null,
      sectionId: null,
    });
  });

  it("tells no one when the goal is already in that Lesson", () => {
    const store = makeStore();
    let heard = 0;
    store.subscribe(() => heard++);

    expect(store.setGoalLesson("a", "lesson-s1")).toEqual({ ok: true });

    expect(heard).toBe(0);
  });

  it("refuses a Lesson that's gone", () => {
    const store = makeStore();

    expect(store.setGoalLesson("a", "gone")).toEqual({
      ok: false,
      reason: "missing-lesson",
      lessonId: "gone",
    });
    expect(store.getState().goals.find((g) => g.id === "a")?.lessonId).toBe(
      "lesson-s1"
    );
  });

  it("refuses a goal that has been deleted", () => {
    const store = makeStore();
    store.deleteGoal("a");

    expect(store.setGoalLesson("a", "lesson-s2")).toEqual({
      ok: false,
      reason: "missing-goal",
      goalId: "a",
    });
  });
});

describe("Sections", () => {
  it("renames a Section", () => {
    const store = makeStore();

    expect(store.renameSection("s2", "Expert")).toEqual({ ok: true });

    expect(store.getState().sections.map((s) => s.title)).toEqual([
      "Basics",
      "Expert",
    ]);
  });

  it("refuses to rename a Section it doesn't have", () => {
    const store = makeStore();

    expect(store.renameSection("gone", "Expert")).toEqual({
      ok: false,
      reason: "missing-section",
      sectionId: "gone",
    });
  });

  it("adds a Section after another, ahead of the rest", () => {
    const store = makeStore();

    const result = store.addSection({
      title: "Middle",
      adjacentSectionId: "s1",
      position: "after",
    });

    expect(result).toEqual({
      ok: true,
      section: { id: "new-1", title: "Middle" },
    });
    expect(store.getState().sections.map((s) => s.title)).toEqual([
      "Basics",
      "Middle",
      "Advanced",
    ]);
  });

  it("adds a Section before another", () => {
    const store = makeStore();

    store.addSection({
      title: "First",
      adjacentSectionId: "s1",
      position: "before",
    });

    expect(store.getState().sections.map((s) => s.title)).toEqual([
      "First",
      "Basics",
      "Advanced",
    ]);
  });

  it("adds a Section at the end when given no neighbour", () => {
    const store = makeStore();

    store.addSection({ title: "Last" });

    expect(store.getState().sections.map((s) => s.title)).toEqual([
      "Basics",
      "Advanced",
      "Last",
    ]);
  });

  it("refuses to add next to a Section that doesn't exist", () => {
    const store = makeStore();

    const result = store.addSection({
      title: "Lost",
      adjacentSectionId: "gone",
      position: "after",
    });

    expect(result).toEqual({
      ok: false,
      reason: "missing-section",
      sectionId: "gone",
    });
    expect(store.getState().sections).toHaveLength(2);
  });

  it("moves a Section down and back up, keeping its goals", () => {
    const store = makeStore();

    expect(store.moveSection("s1", "down")).toEqual({ ok: true });
    expect(store.getState().sections.map((s) => s.id)).toEqual(["s2", "s1"]);

    store.moveSection("s1", "up");
    expect(store.getState().sections.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(store.getState().goals).toEqual(seed.goals);
  });

  it("leaves the order alone moving the first Section up or the last down", () => {
    const store = makeStore();
    let changes = 0;
    store.subscribe(() => changes++);

    expect(store.moveSection("s1", "up")).toEqual({ ok: true });
    expect(store.moveSection("s2", "down")).toEqual({ ok: true });

    expect(store.getState().sections.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(changes).toBe(0);
  });

  it("refuses to move a Section that doesn't exist", () => {
    const store = makeStore();

    expect(store.moveSection("gone", "up")).toEqual({
      ok: false,
      reason: "missing-section",
      sectionId: "gone",
    });
  });
});
