import type {
  PlanningSlot,
  SharedPlanningSnapshot,
} from "@/packages/planning-diagram/tab-sync";

export function sharedStorage() {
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
