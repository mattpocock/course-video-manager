import { describe, expect, it, vi } from "vitest";
import {
  createDatabasePlanningStore,
  type GoalDatabase,
  type GoalWrite,
  type GoalWriteAnswer,
} from "@/packages/planning-diagram/database-store";
import type { PlanningSeed } from "@/packages/planning-diagram/store";
import { sharedStorage } from "./shared-storage";

const a = { id: "a", sectionId: "s1", title: "Read a type", priority: 2 };
const b = { id: "b", sectionId: "s1", title: "Write a type", priority: 2 };
const c = { id: "c", sectionId: "s1", title: "Infer a type", priority: 2 };

const seed: PlanningSeed = {
  sections: [
    { id: "s1", title: "Basics" },
    { id: "s2", title: "Generics" },
  ],
  goals: [a, b, c],
  dependencies: [],
};

function fakeDatabase() {
  const writes: GoalWrite[] = [];
  let answer: (write: GoalWrite) => Promise<GoalWriteAnswer> = () =>
    Promise.resolve({ ok: true });
  const database: GoalDatabase = {
    write(write) {
      writes.push(write);
      return answer(write);
    },
  };
  return {
    database,
    writes,
    answerWith(next: (write: GoalWrite) => Promise<GoalWriteAnswer>) {
      answer = next;
    },
  };
}

let ids = 0;
function openPage(
  storage: ReturnType<typeof sharedStorage>,
  options: {
    seed?: PlanningSeed;
    db?: ReturnType<typeof fakeDatabase>;
  } = {}
) {
  const db = options.db ?? fakeDatabase();
  const refusals: string[] = [];
  const failures: unknown[] = [];
  let revalidations = 0;
  const store = createDatabasePlanningStore({
    seed: options.seed ?? seed,
    slot: storage.slot(),
    database: db.database,
    tabId: `tab-${++ids}`,
    newId: () => `new-${++ids}`,
    onRefused: (message) => refusals.push(message),
    onFailed: (error) => failures.push(error),
    revalidate: () => revalidations++,
  });
  const stopListening = store.listen();
  return {
    store,
    db,
    refusals,
    failures,
    revalidations: () => revalidations,
    stopListening,
  };
}

describe("a Planning store whose goals live in the database", () => {
  it("opens on the database's goals, not this browser's saved copy", () => {
    const storage = sharedStorage();
    const earlier = openPage(storage);
    earlier.store.addDependency({ prerequisiteId: "a", dependentId: "b" });
    earlier.store.renameGoal("a", "Renamed in this browser only");

    const later = openPage(storage, {
      seed: {
        ...seed,
        goals: [
          {
            id: "a",
            sectionId: "s1",
            title: "Renamed by an agent",
            priority: 1,
          },
          ...seed.goals.slice(1),
        ],
      },
    });

    expect(later.store.getState().goals[0]).toEqual({
      id: "a",
      sectionId: "s1",
      title: "Renamed by an agent",
      priority: 1,
    });
    expect(later.store.getState().dependencies).toEqual([
      { prerequisiteId: "a", dependentId: "b" },
    ]);
  });

  it("shows a goal created elsewhere once the database is read again", () => {
    const storage = sharedStorage();
    const page = openPage(storage);
    const created = {
      id: "d",
      sectionId: "s2",
      title: "By the CLI",
      priority: 2,
    };

    page.store.adoptGoals({ ...seed, goals: [...seed.goals, created] });

    expect(page.store.getState().goals).toContainEqual(created);
  });

  it("drops a goal deleted elsewhere, and its dependencies come back with it", () => {
    const storage = sharedStorage();
    const page = openPage(storage);
    page.store.addDependency({ prerequisiteId: "a", dependentId: "b" });
    page.store.addDependency({ prerequisiteId: "b", dependentId: "c" });

    page.store.adoptGoals({ ...seed, goals: [a, c] });

    expect(page.store.getState().goals.map((g) => g.id)).toEqual(["a", "c"]);
    expect(page.store.getState().dependencies).toEqual([]);

    page.store.adoptGoals(seed);

    expect(page.store.getState().dependencies).toEqual([
      { prerequisiteId: "a", dependentId: "b" },
      { prerequisiteId: "b", dependentId: "c" },
    ]);
  });

  it("shares what it read from the database with the browser's other tabs", () => {
    const storage = sharedStorage();
    const first = openPage(storage);
    const second = openPage(storage);
    const created = {
      id: "d",
      sectionId: "s2",
      title: "By the CLI",
      priority: 2,
    };

    first.store.adoptGoals({ ...seed, goals: [...seed.goals, created] });
    storage.deliver();

    expect(second.store.getState().goals).toContainEqual(created);
  });

  it("writes each goal edit through to the database, in order", async () => {
    const storage = sharedStorage();
    const page = openPage(storage);

    page.store.renameGoal("a", "Read a type annotation");
    page.store.moveGoal("a", "s2");
    page.store.setGoalPriority("a", 1);
    const added = page.store.addGoal({ sectionId: "s1", title: "New" });
    page.store.deleteGoal("b");
    page.store.restoreGoal({ ...b, title: "ignored" });
    await page.store.settled();

    if (!added.ok) throw new Error("addGoal was refused");
    expect(page.db.writes).toEqual([
      { type: "rename", goalId: "a", title: "Read a type annotation" },
      { type: "move", goalId: "a", sectionId: "s2" },
      { type: "set-priority", goalId: "a", priority: 1 },
      { type: "create", goal: added.goal },
      { type: "delete", goalId: "b" },
      { type: "restore", goal: b },
    ]);
  });

  it("sends nothing for a refused edit, a dependency, or restoring a live goal", async () => {
    const storage = sharedStorage();
    const page = openPage(storage);

    page.store.renameGoal("missing", "x");
    page.store.moveGoal("a", "missing-section");
    page.store.addDependency({ prerequisiteId: "a", dependentId: "b" });
    page.store.removeDependency({ prerequisiteId: "a", dependentId: "b" });
    page.store.restoreGoal(a);
    await page.store.settled();

    expect(page.db.writes).toEqual([]);
  });

  it("says when the database refuses a write, and reads it again", async () => {
    const storage = sharedStorage();
    const page = openPage(storage);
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
    const storage = sharedStorage();
    const page = openPage(storage);
    const error = new Error("offline");
    page.db.answerWith(() => Promise.reject(error));

    page.store.renameGoal("a", "x");
    await page.store.settled();

    expect(page.failures).toEqual([error]);
    expect(page.revalidations()).toBe(1);
  });

  it("holds off a database read that lands mid-write, and reads again after", async () => {
    const storage = sharedStorage();
    const page = openPage(storage);
    let finish: (answer: GoalWriteAnswer) => void = () => {};
    page.db.answerWith(
      () => new Promise<GoalWriteAnswer>((resolve) => (finish = resolve))
    );

    page.store.renameGoal("a", "Saving");
    page.store.adoptGoals(seed);

    expect(page.store.getState().goals[0]?.title).toBe("Saving");
    expect(page.revalidations()).toBe(0);
    await vi.waitFor(() => expect(page.db.writes).toHaveLength(1));
    finish({ ok: true });
    await page.store.settled();
    expect(page.revalidations()).toBe(1);
  });
});
