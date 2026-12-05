import type {
  InMemoryPlanningStore,
  PlanningSnapshot,
  PlanningStore,
} from "./store";

/** What the tabs share: the graph, stamped by the tab that wrote it last. */
export interface SharedPlanningSnapshot {
  revision: number;
  writer: string;
  snapshot: PlanningSnapshot;
}

/**
 * Storage every tab of one browser reads and writes (localStorage, in the
 * app). `subscribe` hears only other tabs' writes, like a `storage` event.
 */
export interface PlanningSlot {
  read(): SharedPlanningSnapshot | null;
  write(shared: SharedPlanningSnapshot): void;
  subscribe(listener: () => void): () => void;
}

export interface TabSyncedPlanningStore extends PlanningStore {
  /** Hears other tabs' writes until the returned function is called. */
  listen(): () => void;
  /**
   * Replaces the shared graph with `change` of the latest copy, and shares
   * the result with the other tabs when it differs.
   */
  update(change: (current: PlanningSnapshot) => PlanningSnapshot): void;
}

/**
 * Makes `store` one tab's copy of a graph every tab shares through `slot`.
 *
 * The slot is the truth. A tab takes the slot's copy whenever another tab has
 * written one, and again just before each of its own writes, so a write made
 * before the other tab's `storage` event arrived lands on top of that tab's
 * edit rather than over it, and the store's rules (no loops) hold across
 * tabs. Within the prototype's limits: two writes in different tabs within
 * the few milliseconds storage takes to reach the other tab can still race,
 * and then the later one wins, whole, in both tabs.
 */
export function syncPlanningStoreAcrossTabs(
  store: InMemoryPlanningStore,
  slot: PlanningSlot,
  options: { tabId: string }
): TabSyncedPlanningStore {
  let seen: { revision: number; writer: string } | null = null;

  const pull = () => {
    const shared = slot.read();
    if (!shared) return;
    if (seen?.revision === shared.revision && seen.writer === shared.writer)
      return;
    seen = { revision: shared.revision, writer: shared.writer };
    store.adopt(shared.snapshot);
  };

  const push = () => {
    const shared: SharedPlanningSnapshot = {
      revision: (seen?.revision ?? 0) + 1,
      writer: options.tabId,
      snapshot: store.snapshot(),
    };
    seen = { revision: shared.revision, writer: shared.writer };
    slot.write(shared);
  };

  const write =
    <Args extends unknown[], Result>(method: (...args: Args) => Result) =>
    (...args: Args): Result => {
      pull();
      let changed = false;
      const stop = store.subscribe(() => {
        changed = true;
      });
      try {
        return method(...args);
      } finally {
        stop();
        if (changed) push();
      }
    };

  pull();
  if (!seen) push();

  return {
    getState: () => store.getState(),
    subscribe: (listener) => store.subscribe(listener),
    addGoal: write(store.addGoal),
    renameGoal: write(store.renameGoal),
    moveGoal: write(store.moveGoal),
    setGoalPriority: write(store.setGoalPriority),
    deleteGoal: write(store.deleteGoal),
    restoreGoal: write(store.restoreGoal),
    addDependency: write(store.addDependency),
    removeDependency: write(store.removeDependency),
    addSection: write(store.addSection),
    moveSection: write(store.moveSection),
    listen() {
      pull();
      return slot.subscribe(pull);
    },
    update(change) {
      pull();
      const current = store.snapshot();
      const next = change(current);
      if (JSON.stringify(next) === JSON.stringify(current)) return;
      store.adopt(next);
      push();
    },
  };
}
