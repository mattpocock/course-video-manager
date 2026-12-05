import type { PlanningStore } from "@/packages/planning-diagram/store";

export type AgentEditKind =
  | "add-goal"
  | "rename-goal"
  | "delete-goal"
  | "add-dependency"
  | "delete-dependency";

export const AGENT_EDITS: { kind: AgentEditKind; label: string }[] = [
  { kind: "add-goal", label: "Add goal" },
  { kind: "rename-goal", label: "Rename goal" },
  { kind: "delete-goal", label: "Delete goal" },
  { kind: "add-dependency", label: "Add dependency" },
  { kind: "delete-dependency", label: "Delete dependency" },
];

const VERBS = ["Explain", "Apply", "Compare", "Recognise", "Debug", "Design"];

const quote = (title: string) =>
  `“${title.length > 40 ? `${title.slice(0, 39)}…` : title}”`;

type PickOne = <T>(items: readonly T[]) => T | undefined;

function addGoal(store: PlanningStore, anyOf: PickOne): string | null {
  const { goals, sections } = store.getState();
  const section = anyOf(sections);
  if (!section) return null;
  const title = `${anyOf(VERBS) ?? "Explain"} a new idea (agent ${goals.length + 1})`;
  const added = store.addGoal({ sectionId: section.id, title });
  return added.ok ? `Added ${quote(title)}` : null;
}

function renameGoal(store: PlanningStore, anyOf: PickOne): string | null {
  const goal = anyOf(store.getState().goals);
  if (!goal) return null;
  const rest = goal.title.split(" ").slice(1).join(" ") || goal.title;
  const title = `${anyOf(VERBS) ?? "Explain"} ${rest}`;
  store.renameGoal(
    goal.id,
    title === goal.title ? `${title} (revised)` : title
  );
  return `Renamed ${quote(goal.title)}`;
}

function deleteGoal(store: PlanningStore, anyOf: PickOne): string | null {
  const goal = anyOf(store.getState().goals);
  if (!goal) return null;
  store.deleteGoal(goal.id);
  return `Deleted ${quote(goal.title)}`;
}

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
  "add-goal": addGoal,
  "rename-goal": renameGoal,
  "delete-goal": deleteGoal,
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
