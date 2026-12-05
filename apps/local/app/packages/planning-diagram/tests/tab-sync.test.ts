import { describe, expect, it } from "vitest";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
} from "@/packages/planning-diagram/store";
import {
  syncPlanningStoreAcrossTabs,
  type PlanningSlot,
  type SharedPlanningSnapshot,
} from "@/packages/planning-diagram/tab-sync";

const seed: PlanningSeed = {
  sections: [{ id: "s1", title: "Basics" }],
  goals: [
    { id: "a", sectionId: "s1", title: "Read a type", priority: 2 },
    { id: "b", sectionId: "s1", title: "Write a type", priority: 2 },
    { id: "c", sectionId: "s1", title: "Infer a type", priority: 2 },
  ],
  dependencies: [],
};

function sharedStorage() {
  let value: SharedPlanningSnapshot | null = null;
  const tabs: { listeners: Set<() => void> }[] = [];
  let pending: (() => void)[] = [];
  return {
    current: () => value,
    clear: () => {
      value = null;
    },
    slot(): PlanningSlot {
      const tab = { listeners: new Set<() => void>() };
      tabs.push(tab);
      return {
        read: () => value,
        write(next) {
          value = next;
          for (const other of tabs) {
            if (other === tab) continue;
            pending.push(() => {
              for (const listener of other.listeners) listener();
            });
          }
        },
        subscribe(listener) {
          tab.listeners.add(listener);
          return () => tab.listeners.delete(listener);
        },
      };
    },
    deliver() {
      const now = pending;
      pending = [];
      for (const run of now) run();
    },
  };
}

let ids = 0;
const openTab = (storage: ReturnType<typeof sharedStorage>) => {
  const store = syncPlanningStoreAcrossTabs(
    createInMemoryPlanningStore(seed, { newId: () => `new-${++ids}` }),
    storage.slot(),
    { tabId: `tab-${++ids}` }
  );
  const stopListening = store.listen();
  return Object.assign(store, { stopListening });
};

describe("a Planning store shared across tabs", () => {
  it("opens a second tab on the first tab's graph", () => {
    const storage = sharedStorage();
    const first = openTab(storage);
    first.addDependency({ prerequisiteId: "a", dependentId: "b" });

    const second = openTab(storage);

    expect(second.getState()).toEqual(first.getState());
  });

  it("brings one tab's edit to the other, and tells its subscribers", () => {
    const storage = sharedStorage();
    const first = openTab(storage);
    const second = openTab(storage);
    let heard = 0;
    second.subscribe(() => heard++);

    first.renameGoal("a", "Read a type annotation");
    storage.deliver();

    expect(second.getState()).toEqual(first.getState());
    expect(heard).toBe(1);
  });

  it("keeps both edits when a tab writes before it has heard the other's", () => {
    const storage = sharedStorage();
    const first = openTab(storage);
    const second = openTab(storage);

    first.renameGoal("a", "Read a type annotation");
    second.addDependency({ prerequisiteId: "a", dependentId: "b" });
    storage.deliver();

    const expected = {
      ...seed,
      goals: [
        {
          id: "a",
          sectionId: "s1",
          title: "Read a type annotation",
          priority: 2,
        },
        ...seed.goals.slice(1),
      ],
      dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
    };
    expect(first.getState()).toEqual(expected);
    expect(second.getState()).toEqual(expected);
  });

  it("refuses a dependency that closes a loop with the other tab's", () => {
    const storage = sharedStorage();
    const first = openTab(storage);
    const second = openTab(storage);

    first.addDependency({ prerequisiteId: "a", dependentId: "b" });
    const result = second.addDependency({
      prerequisiteId: "b",
      dependentId: "a",
    });

    expect(result).toEqual({
      ok: false,
      reason: "cycle",
      loop: ["b", "a", "b"],
    });
  });

  it("restores, in one tab, a goal the other tab deleted, with its dependencies", () => {
    const storage = sharedStorage();
    const first = openTab(storage);
    const second = openTab(storage);
    first.addDependency({ prerequisiteId: "a", dependentId: "b" });
    first.deleteGoal("b");
    storage.deliver();

    second.restoreGoal({
      id: "b",
      sectionId: "s1",
      title: "stale",
      priority: 2,
    });

    expect(second.getState().dependencies).toEqual([
      { prerequisiteId: "a", dependentId: "b" },
    ]);
  });

  it("writes nothing for a write that changed nothing", () => {
    const storage = sharedStorage();
    const first = openTab(storage);
    const before = storage.current();

    first.removeDependency({ prerequisiteId: "a", dependentId: "b" });

    expect(storage.current()).toBe(before);
  });

  it("follows a reseed in another tab, even to an older revision", () => {
    const storage = sharedStorage();
    const first = openTab(storage);
    first.renameGoal("a", "x");
    first.renameGoal("a", "y");
    storage.clear();

    openTab(storage);
    storage.deliver();

    expect(first.getState()).toEqual(seed);
  });

  it("stops hearing other tabs once it stops listening", () => {
    const storage = sharedStorage();
    const first = openTab(storage);
    const second = openTab(storage);
    second.stopListening();

    first.renameGoal("a", "x");
    storage.deliver();

    expect(second.getState()).toEqual(seed);
  });
});
