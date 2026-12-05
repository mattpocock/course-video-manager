import type { PlanningStore } from "@/packages/planning-diagram/store";

export type AgentEditKind = "add-dependency" | "delete-dependency";

export const AGENT_EDITS: { kind: AgentEditKind; label: string }[] = [
  { kind: "add-dependency", label: "Add dependency" },
  { kind: "delete-dependency", label: "Delete dependency" },
];

const quote = (title: string) =>
  `“${title.length > 40 ? `${title.slice(0, 39)}…` : title}”`;

type PickOne = <T>(items: readonly T[]) => T | undefined;

const titleIn = (store: PlanningStore, goalId: string) =>
  quote(store.getState().goals.find((g) => g.id === goalId)?.title ?? goalId);

function addDependency(store: PlanningStore, anyOf: PickOne): string | null {
  const { goals } = store.getState();
  for (let attempt = 0; attempt < 20; attempt++) {
    const a = anyOf(goals);
    const b = anyOf(goals);
    if (!a || !b || a.id === b.id) continue;
    const dependency = { prerequisiteId: a.id, dependentId: b.id };
    const exists = store
      .getState()
      .dependencies.some(
        (d) => d.prerequisiteId === a.id && d.dependentId === b.id
      );
    if (exists || !store.addDependency(dependency).ok) continue;
    return `Linked ${titleIn(store, a.id)} → ${titleIn(store, b.id)}`;
  }
  return null;
}

function deleteDependency(store: PlanningStore, anyOf: PickOne): string | null {
  const dependency = anyOf(store.getState().dependencies);
  if (!dependency) return null;
  const description = `Unlinked ${titleIn(store, dependency.prerequisiteId)} → ${titleIn(store, dependency.dependentId)}`;
  store.removeDependency(dependency);
  return description;
}

const EDITS: Record<
  AgentEditKind,
  (store: PlanningStore, anyOf: PickOne) => string | null
> = {
  "add-dependency": addDependency,
  "delete-dependency": deleteDependency,
};

export function simulateAgentEdit(
  store: PlanningStore,
  kind: AgentEditKind,
  pick: (bound: number) => number
): string | null {
  const anyOf: PickOne = (items) =>
    items.length === 0 ? undefined : items[pick(items.length)];
  return EDITS[kind](store, anyOf);
}
