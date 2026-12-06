import { describe, expect, it, vi } from "vitest";
import {
  createDatabasePlanningStore,
  type DependencyWrite,
  type DependencyWriteAnswer,
  type GoalDatabase,
  type GoalWrite,
  type GoalWriteAnswer,
  type SectionWrite,
  type SectionWriteAnswer,
} from "@/packages/planning-diagram/database-store";
import type { PlanningSeed } from "@/packages/planning-diagram/store";

const a = {
  id: "a",
  lessonId: "lesson-s1",
  sectionId: "s1",
  title: "Read a type",
  priority: 2,
};
const b = {
  id: "b",
  lessonId: "lesson-s1",
  sectionId: "s1",
  title: "Write a type",
  priority: 2,
};
const c = {
  id: "c",
  lessonId: "lesson-s1",
  sectionId: "s1",
  title: "Infer a type",
  priority: 2,
};

const seed: PlanningSeed = {
  sections: [
    { id: "s1", title: "Basics" },
    { id: "s2", title: "Generics" },
  ],
  lessons: [{ id: "lesson-s1", sectionId: "s1", title: "Reading types" }],
  goals: [a, b, c],
  dependencies: [],
};

function fakeDatabase() {
  const writes: (GoalWrite | SectionWrite | DependencyWrite)[] = [];
  let answer: (write: GoalWrite) => Promise<GoalWriteAnswer> = () =>
    Promise.resolve({ ok: true });
  let sectionAnswer: (write: SectionWrite) => Promise<SectionWriteAnswer> = (
    write
  ) =>
    Promise.resolve(
      write.type === "add-section"
        ? { ok: true, sectionId: `saved-${write.section.id}` }
        : write.type === "add-lesson"
          ? { ok: true, lessonId: `saved-${write.lesson.id}` }
          : { ok: true }
    );
  let dependencyAnswer: (
    write: DependencyWrite
  ) => Promise<DependencyWriteAnswer> = () => Promise.resolve({ ok: true });
  const database: GoalDatabase = {
    write(write) {
      writes.push(write);
      return answer(write);
    },
    writeSection(write) {
      writes.push(write);
      return sectionAnswer(write);
    },
    writeDependency(write) {
      writes.push(write);
      return dependencyAnswer(write);
    },
  };
  return {
    database,
    writes,
    answerWith(next: (write: GoalWrite) => Promise<GoalWriteAnswer>) {
      answer = next;
    },
    answerDependenciesWith(
      next: (write: DependencyWrite) => Promise<DependencyWriteAnswer>
    ) {
      dependencyAnswer = next;
    },
    answerSectionsWith(
      next: (write: SectionWrite) => Promise<SectionWriteAnswer>
    ) {
      sectionAnswer = next;
    },
  };
}

let ids = 0;
function openPage(
  options: {
    seed?: PlanningSeed;
    db?: ReturnType<typeof fakeDatabase>;
  } = {}
) {
  const db = options.db ?? fakeDatabase();
  const refusals: string[] = [];
  const failures: unknown[] = [];
  const loops: (readonly string[])[] = [];
  let revalidations = 0;
  const store = createDatabasePlanningStore({
    seed: options.seed ?? seed,
    database: db.database,
    newId: () => `new-${++ids}`,
    onRefused: (message) => refusals.push(message),
    onLoopRefused: (loop) => loops.push(loop),
    onFailed: (error) => failures.push(error),
    revalidate: () => revalidations++,
  });
  return {
    store,
    db,
    refusals,
    failures,
    loops,
    revalidations: () => revalidations,
  };
}

describe("a Planning store whose goals live in the database", () => {
  it("opens on the database's goals and dependencies", () => {
    const page = openPage({
      seed: {
        ...seed,
        dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
      },
    });

    expect(page.store.getState().goals).toEqual([a, b, c]);
    expect(page.store.getState().dependencies).toEqual([
      { prerequisiteId: "a", dependentId: "b" },
    ]);
  });

  it("shows a goal created elsewhere once the database is read again", () => {
    const page = openPage();
    const created = {
      id: "d",
      lessonId: "lesson-s2",
      sectionId: "s2",
      title: "By the CLI",
      priority: 2,
    };

    page.store.adoptDatabase({ ...seed, goals: [...seed.goals, created] });

    expect(page.store.getState().goals).toContainEqual(created);
  });

  it("takes the database's dependencies as the truth when it reads them again", async () => {
    const page = openPage();
    page.store.addDependency({ prerequisiteId: "a", dependentId: "b" });
    await page.store.settled();

    page.store.adoptDatabase({
      ...seed,
      dependencies: [{ prerequisiteId: "b", dependentId: "c" }],
    });

    expect(page.store.getState().dependencies).toEqual([
      { prerequisiteId: "b", dependentId: "c" },
    ]);
  });

  it("drops a goal deleted elsewhere, with its dependencies", () => {
    const page = openPage({
      seed: {
        ...seed,
        dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
      },
    });

    page.store.adoptDatabase({ ...seed, goals: [a, c], dependencies: [] });

    expect(page.store.getState().goals.map((g) => g.id)).toEqual(["a", "c"]);
    expect(page.store.getState().dependencies).toEqual([]);
  });

  it("writes each goal edit through to the database, in order", async () => {
    const page = openPage();

    page.store.renameGoal("a", "Read a type annotation");
    page.store.setGoalPriority("a", 1);
    page.store.setGoalDescription("a", "What reading a type means");
    const added = page.store.addGoal({ title: "New" });
    page.store.deleteGoal("b");
    page.store.restoreGoal({ ...b, title: "ignored" });
    await page.store.settled();

    expect(added.goal).toMatchObject({ lessonId: null, sectionId: null });
    expect(page.db.writes).toEqual([
      { type: "rename", goalId: "a", title: "Read a type annotation" },
      { type: "set-priority", goalId: "a", priority: 1 },
      {
        type: "set-description",
        goalId: "a",
        description: "What reading a type means",
      },
      { type: "create", goal: added.goal },
      { type: "delete", goalId: "b" },
      { type: "restore", goal: b },
    ]);
  });

  it("sends nothing for a refused edit, or restoring a live goal", async () => {
    const page = openPage();

    page.store.renameGoal("missing", "x");
    page.store.setGoalDescription("missing", "x");
    page.store.restoreGoal(a);
    await page.store.settled();

    expect(page.db.writes).toEqual([]);
  });

  it("says when the database refuses a write, and reads it again", async () => {
    const page = openPage();
    page.db.answerWith(() =>
      Promise.resolve({
        ok: false,
        refused:
          "This Learning Goal changed elsewhere. Reload to see the latest.",
      })
    );

    page.store.renameGoal("a", "x");
    await page.store.settled();

    expect(page.refusals).toEqual([
      "This Learning Goal changed elsewhere. Reload to see the latest.",
    ]);
    expect(page.revalidations()).toBe(1);
  });

  it("says when a write fails, and reads the database again", async () => {
    const page = openPage();
    const error = new Error("offline");
    page.db.answerWith(() => Promise.reject(error));

    page.store.renameGoal("a", "x");
    await page.store.settled();

    expect(page.failures).toEqual([error]);
    expect(page.revalidations()).toBe(1);
  });

  it("holds off a database read that lands mid-write, and reads again after", async () => {
    const page = openPage();
    let finish: (answer: GoalWriteAnswer) => void = () => {};
    page.db.answerWith(
      () => new Promise<GoalWriteAnswer>((resolve) => (finish = resolve))
    );

    page.store.renameGoal("a", "Saving");
    page.store.adoptDatabase(seed);

    expect(page.store.getState().goals[0]?.title).toBe("Saving");
    expect(page.revalidations()).toBe(0);
    await vi.waitFor(() => expect(page.db.writes).toHaveLength(1));
    finish({ ok: true });
    await page.store.settled();
    expect(page.revalidations()).toBe(1);
  });
});

describe("Section edits in a Planning store whose goals live in the database", () => {
  it("moves a Section at once and saves the Draft's new Section order", async () => {
    const page = openPage();

    page.store.moveSection("s2", "up");

    expect(page.store.getState().sections.map((s) => s.id)).toEqual([
      "s2",
      "s1",
    ]);
    await page.store.settled();
    expect(page.db.writes).toEqual([
      { type: "reorder-sections", sectionIds: ["s2", "s1"] },
    ]);
  });

  it("sends nothing moving the first Section up", async () => {
    const page = openPage();

    page.store.moveSection("s1", "up");

    await page.store.settled();
    expect(page.db.writes).toEqual([]);
  });

  it("shows a new Section at once, saves it next to its neighbour, then reads the database for its id", async () => {
    const page = openPage();

    const added = page.store.addSection({
      title: "Middle",
      adjacentSectionId: "s1",
      position: "after",
    });

    expect(page.store.getState().sections.map((s) => s.title)).toEqual([
      "Basics",
      "Middle",
      "Generics",
    ]);
    await page.store.settled();
    if (!added.ok) throw new Error("not added");
    expect(page.db.writes).toEqual([
      {
        type: "add-section",
        section: added.section,
        adjacentSectionId: "s1",
        position: "after",
      },
    ]);
    expect(page.revalidations()).toBe(1);
  });

  it("names a new Section by its saved id in every write after it", async () => {
    const page = openPage();
    const added = page.store.addSection({ title: "Later" });
    if (!added.ok) throw new Error("not added");
    const local = added.section.id;

    page.store.addSection({
      title: "After it",
      adjacentSectionId: local,
      position: "after",
    });
    page.store.moveSection(local, "up");

    await page.store.settled();
    const saved = `saved-${local}`;
    expect(page.db.writes.slice(1)).toEqual([
      expect.objectContaining({ adjacentSectionId: saved }),
      {
        type: "reorder-sections",
        sectionIds: ["s1", saved, "s2", expect.stringMatching(/^saved-/)],
      },
    ]);
  });

  it("renames a Section at once and saves the new title", async () => {
    const page = openPage();

    page.store.renameSection("s2", "Expert");

    expect(
      page.store.getState().sections.find((s) => s.id === "s2")?.title
    ).toBe("Expert");
    await page.store.settled();
    expect(page.db.writes).toEqual([
      { type: "rename-section", sectionId: "s2", title: "Expert" },
    ]);
  });

  it("renames a Lesson at once and saves the new title", async () => {
    const page = openPage();

    page.store.renameLesson("lesson-s1", "Reading generics");

    expect(page.store.getState().lessons[0]?.title).toBe("Reading generics");
    await page.store.settled();
    expect(page.db.writes).toEqual([
      {
        type: "rename-lesson",
        lessonId: "lesson-s1",
        title: "Reading generics",
      },
    ]);
  });

  it("sets a Lesson's Lesson Dependencies at once and saves them", async () => {
    const page = openPage();

    page.store.setLessonDependencies("lesson-s1", ["elsewhere"]);

    expect(page.store.getState().lessons[0]?.dependencies).toEqual([
      "elsewhere",
    ]);
    await page.store.settled();
    expect(page.db.writes).toEqual([
      {
        type: "set-lesson-dependencies",
        lessonId: "lesson-s1",
        dependencies: ["elsewhere"],
      },
    ]);
  });

  it("sets a new Lesson's Lesson Dependencies under its saved id", async () => {
    const page = openPage();
    const added = page.store.addLesson({ sectionId: "s1", title: "Later" });
    if (!added.ok) throw new Error("not added");

    page.store.setLessonDependencies("lesson-s1", [added.lesson.id]);

    await page.store.settled();
    expect(page.db.writes.at(-1)).toEqual({
      type: "set-lesson-dependencies",
      lessonId: "lesson-s1",
      dependencies: [`saved-${added.lesson.id}`],
    });
  });

  it("deletes a Lesson at once, freeing its goals, and saves the delete", async () => {
    const page = openPage();

    expect(page.store.deleteLesson("lesson-s1")).toEqual({ ok: true });

    expect(page.store.getState().lessons).toEqual([]);
    expect(page.store.getState().goals.map((g) => g.lessonId)).toEqual([
      null,
      null,
      null,
    ]);
    await page.store.settled();
    expect(page.db.writes).toEqual([
      { type: "delete-lesson", lessonId: "lesson-s1" },
    ]);
  });

  it("deletes a new Lesson under its saved id", async () => {
    const page = openPage();
    const added = page.store.addLesson({ sectionId: "s1", title: "Later" });
    if (!added.ok) throw new Error("not added");

    page.store.deleteLesson(added.lesson.id);

    await page.store.settled();
    expect(page.db.writes.at(-1)).toEqual({
      type: "delete-lesson",
      lessonId: `saved-${added.lesson.id}`,
    });
  });

  it("sends nothing deleting a Lesson it doesn't have", async () => {
    const page = openPage();

    page.store.deleteLesson("gone");

    await page.store.settled();
    expect(page.db.writes).toEqual([]);
  });

  it("sends nothing setting the Lesson Dependencies of a Lesson it doesn't have", async () => {
    const page = openPage();

    page.store.setLessonDependencies("gone", []);

    await page.store.settled();
    expect(page.db.writes).toEqual([]);
  });

  it("shows a new Lesson at once, saves it at the end of its Section, then reads the database", async () => {
    const page = openPage();

    const added = page.store.addLesson({ sectionId: "s2", title: "Generics" });

    if (!added.ok) throw new Error("not added");
    expect(page.store.getState().lessons.map((l) => l.title)).toEqual([
      "Reading types",
      "Generics",
    ]);
    await page.store.settled();
    expect(page.db.writes).toEqual([
      { type: "add-lesson", lesson: added.lesson },
    ]);
    expect(page.revalidations()).toBe(1);
  });

  it("names a new Lesson by its saved id once the database answers, and in every write after it", async () => {
    const page = openPage();
    const added = page.store.addLesson({ sectionId: "s1", title: "Later" });
    if (!added.ok) throw new Error("not added");
    const local = added.lesson.id;

    page.store.renameLesson(local, "Renamed");

    await page.store.settled();
    const saved = `saved-${local}`;
    expect(page.db.writes.at(-1)).toEqual({
      type: "rename-lesson",
      lessonId: saved,
      title: "Renamed",
    });
    expect(page.store.savedLessonId(local)).toBe(saved);
    expect(page.store.getState().lessons.map((l) => l.id)).toEqual([
      "lesson-s1",
      saved,
    ]);
  });

  it("puts a goal in a new Lesson under the Lesson's saved id", async () => {
    const page = openPage();
    const added = page.store.addLesson({ sectionId: "s2", title: "Fresh" });
    if (!added.ok) throw new Error("not added");

    page.store.setGoalLesson("a", added.lesson.id);

    await page.store.settled();
    expect(page.db.writes.at(-1)).toEqual({
      type: "set-lesson",
      goalId: "a",
      lessonId: `saved-${added.lesson.id}`,
    });
  });

  it("saves a new Lesson in a new Section under the Section's saved id", async () => {
    const page = openPage();
    const section = page.store.addSection({ title: "Fresh" });
    if (!section.ok) throw new Error("not added");

    page.store.addLesson({ sectionId: section.section.id, title: "First" });

    await page.store.settled();
    expect(page.db.writes.at(-1)).toMatchObject({
      type: "add-lesson",
      lesson: { sectionId: `saved-${section.section.id}`, title: "First" },
    });
  });

  it("sends nothing adding a Lesson to a Section it doesn't have", async () => {
    const page = openPage();

    page.store.addLesson({ sectionId: "gone", title: "Lost" });

    await page.store.settled();
    expect(page.db.writes).toEqual([]);
  });

  it("sends nothing renaming a Lesson it doesn't have", async () => {
    const page = openPage();

    page.store.renameLesson("gone", "Reading generics");

    await page.store.settled();
    expect(page.db.writes).toEqual([]);
  });

  it("moves a goal into a Lesson at once and saves it", async () => {
    const page = openPage({
      seed: {
        ...seed,
        lessons: [
          ...seed.lessons,
          { id: "lesson-s2", sectionId: "s2", title: "Generic types" },
        ],
      },
    });

    page.store.setGoalLesson("a", "lesson-s2");
    page.store.setGoalLesson("b", null);

    expect(page.store.getState().goals.slice(0, 2)).toMatchObject([
      { id: "a", lessonId: "lesson-s2", sectionId: "s2" },
      { id: "b", lessonId: null, sectionId: null },
    ]);
    await page.store.settled();
    expect(page.db.writes).toEqual([
      { type: "set-lesson", goalId: "a", lessonId: "lesson-s2" },
      { type: "set-lesson", goalId: "b", lessonId: null },
    ]);
  });

  it("sends nothing when the goal's Lesson doesn't change, or the Lesson is gone", async () => {
    const page = openPage();

    page.store.setGoalLesson("a", "lesson-s1");
    page.store.setGoalLesson("a", "gone");

    await page.store.settled();
    expect(page.db.writes).toEqual([]);
    expect(page.store.getState().goals[0]?.lessonId).toBe("lesson-s1");
  });

  it("says when the database refuses a Section edit, and reads it again", async () => {
    const page = openPage();
    page.db.answerSectionsWith(() =>
      Promise.resolve({ ok: false, refused: "This Section changed elsewhere." })
    );

    page.store.moveSection("s1", "down");

    await page.store.settled();
    expect(page.refusals).toEqual(["This Section changed elsewhere."]);
    expect(page.revalidations()).toBe(1);
  });
});

describe("arrows in a Planning store whose dependencies live in the database", () => {
  const ab = { prerequisiteId: "a", dependentId: "b" };
  const bc = { prerequisiteId: "b", dependentId: "c" };

  it("writes each new or removed dependency through, in order with goal edits", async () => {
    const page = openPage();

    page.store.addDependency(ab);
    page.store.renameGoal("c", "Infer it");
    page.store.addDependency(bc);
    page.store.removeDependency(ab);
    await page.store.settled();

    expect(page.db.writes).toEqual([
      { type: "add-dependency", dependency: ab },
      { type: "rename", goalId: "c", title: "Infer it" },
      { type: "add-dependency", dependency: bc },
      { type: "remove-dependency", dependency: ab },
    ]);
  });

  it("sends nothing for a loop it refuses itself, or a write that changes nothing", async () => {
    const page = openPage({ seed: { ...seed, dependencies: [ab] } });

    expect(
      page.store.addDependency({ prerequisiteId: "b", dependentId: "a" })
    ).toEqual({ ok: false, reason: "cycle", loop: ["b", "a", "b"] });
    page.store.addDependency(ab);
    page.store.removeDependency(bc);
    page.store.addDependency({ prerequisiteId: "a", dependentId: "gone" });
    await page.store.settled();

    expect(page.db.writes).toEqual([]);
  });

  it("names a loop the database refuses, and reads the database again", async () => {
    const page = openPage();
    page.db.answerDependenciesWith(() =>
      Promise.resolve({ ok: false, loop: ["a", "b", "c", "a"] })
    );

    page.store.addDependency(ab);
    await page.store.settled();

    expect(page.loops).toEqual([["a", "b", "c", "a"]]);
    expect(page.refusals).toEqual([]);
    expect(page.revalidations()).toBe(1);
  });

  it("says when the database refuses a dependency on a goal that's gone, and reads it again", async () => {
    const page = openPage();
    page.db.answerDependenciesWith(() =>
      Promise.resolve({
        ok: false,
        refused:
          "This Learning Goal changed elsewhere. Reload to see the latest.",
      })
    );

    page.store.addDependency(ab);
    await page.store.settled();

    expect(page.refusals).toEqual([
      "This Learning Goal changed elsewhere. Reload to see the latest.",
    ]);
    expect(page.revalidations()).toBe(1);
  });

  it("shows a dependency added elsewhere once the database is read again, without a write", async () => {
    const page = openPage();

    page.store.adoptDatabase({ ...seed, dependencies: [bc] });
    await page.store.settled();

    expect(page.store.getState().dependencies).toEqual([bc]);
    expect(page.db.writes).toEqual([]);
  });

  it("deleting a goal leaves its dependencies to the database, and restoring it brings them back", async () => {
    const page = openPage({ seed: { ...seed, dependencies: [ab, bc] } });

    page.store.deleteGoal("b");
    expect(page.store.getState().dependencies).toEqual([]);
    const restored = page.store.restoreGoal(b);
    await page.store.settled();

    expect(restored).toEqual({ ok: true, refusedLoops: [] });
    expect(page.store.getState().dependencies).toEqual([ab, bc]);
    expect(page.db.writes).toEqual([
      { type: "delete", goalId: "b" },
      { type: "restore", goal: b },
    ]);
    expect(page.revalidations()).toBe(1);
  });

  it("names the loops the database refused on a restore that this page didn't know about", async () => {
    const page = openPage({ seed: { ...seed, dependencies: [ab] } });
    page.db.answerWith((write) =>
      Promise.resolve(
        write.type === "restore"
          ? { ok: true, refusedLoops: [["a", "b", "c", "a"]] }
          : { ok: true }
      )
    );

    page.store.deleteGoal("b");
    page.store.restoreGoal(b);
    await page.store.settled();

    expect(page.loops).toEqual([["a", "b", "c", "a"]]);
    expect(page.revalidations()).toBe(1);
  });

  it("leaves a loop the restore already reported to its caller", async () => {
    const page = openPage({ seed: { ...seed, dependencies: [ab, bc] } });
    page.db.answerWith((write) =>
      Promise.resolve(
        write.type === "restore"
          ? { ok: true, refusedLoops: [["b", "c", "a", "b"]] }
          : { ok: true }
      )
    );
    page.store.deleteGoal("b");
    page.store.addDependency({ prerequisiteId: "c", dependentId: "a" });

    const restored = page.store.restoreGoal(b);
    await page.store.settled();

    expect(restored).toEqual({
      ok: true,
      refusedLoops: [["b", "c", "a", "b"]],
    });
    expect(page.loops).toEqual([]);
  });
});
