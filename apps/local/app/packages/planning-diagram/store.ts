import { findPrerequisitePath } from "./lib/cycle";
import type {
  LearningGoalDependency,
  PlanningGoal,
  PlanningSeed,
  PlanningState,
  PlanningWriteResult,
} from "./lib/types";

export type {
  LearningGoalDependency,
  PlanningGoal,
  PlanningSection,
  PlanningSeed,
  PlanningState,
  PlanningWriteRefusal,
  PlanningWriteResult,
} from "./lib/types";

/**
 * Where a Planning Diagram reads and writes a Course's Learning Goals, their
 * Sections and the Learning Goal Dependencies between them. Every writer (the
 * canvas, an agent, the dev panel) goes through it, so its rules hold for
 * all of them: above all, it never stores a dependency that would close a
 * loop.
 *
 * Writes answer synchronously, so the canvas can refuse an arrow in the same
 * gesture. A real adapter keeps that shape by holding the Course's graph in
 * memory and persisting behind it.
 */
export interface PlanningStore {
  getState(): PlanningState;
  /** Called after every change, from any writer. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** A new goal at the end of its Section. */
  addGoal(goal: {
    sectionId: string;
    title: string;
  }):
    | { ok: true; goal: PlanningGoal }
    | Exclude<PlanningWriteResult, { ok: true }>;
  renameGoal(goalId: string, title: string): PlanningWriteResult;
  /** Deletes the goal and every dependency that names it. */
  deleteGoal(goalId: string): PlanningWriteResult;
  /**
   * Brings a deleted goal back under its own id, as it was when deleted;
   * `fallback` is what to recreate it from when the store no longer has it.
   * A goal that already exists is left alone.
   */
  restoreGoal(fallback: PlanningGoal): PlanningWriteResult;
  /** Refused when it would close a loop. Adding one that exists is a no-op. */
  addDependency(dependency: LearningGoalDependency): PlanningWriteResult;
  /** Removing one that doesn't exist is a no-op. */
  removeDependency(dependency: LearningGoalDependency): PlanningWriteResult;
}

const sameDependency = (a: LearningGoalDependency, b: LearningGoalDependency) =>
  a.prerequisiteId === b.prerequisiteId && a.dependentId === b.dependentId;

/**
 * The prototype's PlanningStore: the whole graph in memory, starting from
 * `seed`. Seed dependencies that would close a loop, or name a goal the seed
 * lacks, are dropped. `newId` names each new goal.
 */
export function createInMemoryPlanningStore(
  seed: PlanningSeed,
  options: { newId: () => string }
): PlanningStore {
  const goalIds = new Set(seed.goals.map((goal) => goal.id));
  let state: PlanningState = {
    sections: seed.sections,
    goals: seed.goals,
    dependencies: [],
  };
  for (const dependency of seed.dependencies) {
    if (!goalIds.has(dependency.prerequisiteId)) continue;
    if (!goalIds.has(dependency.dependentId)) continue;
    if (closesLoop(state.dependencies, dependency)) continue;
    if (state.dependencies.some((d) => sameDependency(d, dependency))) continue;
    state = { ...state, dependencies: [...state.dependencies, dependency] };
  }
  const deleted = new Map<string, PlanningGoal>();
  const listeners = new Set<() => void>();

  const commit = (next: PlanningState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const hasGoal = (goalId: string) => state.goals.some((g) => g.id === goalId);
  const hasSection = (sectionId: string) =>
    state.sections.some((s) => s.id === sectionId);

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    addGoal({ sectionId, title }) {
      if (!hasSection(sectionId)) {
        return { ok: false, reason: "missing-section", sectionId };
      }
      const goal = { id: options.newId(), sectionId, title };
      commit({ ...state, goals: [...state.goals, goal] });
      return { ok: true, goal };
    },
    renameGoal(goalId, title) {
      if (!hasGoal(goalId))
        return { ok: false, reason: "missing-goal", goalId };
      commit({
        ...state,
        goals: state.goals.map((g) => (g.id === goalId ? { ...g, title } : g)),
      });
      return { ok: true };
    },
    deleteGoal(goalId) {
      const goal = state.goals.find((g) => g.id === goalId);
      if (!goal) return { ok: false, reason: "missing-goal", goalId };
      deleted.set(goalId, goal);
      commit({
        ...state,
        goals: state.goals.filter((g) => g.id !== goalId),
        dependencies: state.dependencies.filter(
          (d) => d.prerequisiteId !== goalId && d.dependentId !== goalId
        ),
      });
      return { ok: true };
    },
    restoreGoal(fallback) {
      if (hasGoal(fallback.id)) return { ok: true };
      const goal = deleted.get(fallback.id) ?? fallback;
      if (!hasSection(goal.sectionId)) {
        return {
          ok: false,
          reason: "missing-section",
          sectionId: goal.sectionId,
        };
      }
      deleted.delete(goal.id);
      commit({ ...state, goals: [...state.goals, goal] });
      return { ok: true };
    },
    addDependency(dependency) {
      for (const goalId of [
        dependency.prerequisiteId,
        dependency.dependentId,
      ]) {
        if (!hasGoal(goalId))
          return { ok: false, reason: "missing-goal", goalId };
      }
      if (state.dependencies.some((d) => sameDependency(d, dependency))) {
        return { ok: true };
      }
      const loop = closesLoop(state.dependencies, dependency);
      if (loop) return { ok: false, reason: "cycle", loop };
      commit({ ...state, dependencies: [...state.dependencies, dependency] });
      return { ok: true };
    },
    removeDependency(dependency) {
      if (!state.dependencies.some((d) => sameDependency(d, dependency))) {
        return { ok: true };
      }
      commit({
        ...state,
        dependencies: state.dependencies.filter(
          (d) => !sameDependency(d, dependency)
        ),
      });
      return { ok: true };
    },
  };
}

function closesLoop(
  dependencies: readonly LearningGoalDependency[],
  dependency: LearningGoalDependency
): string[] | null {
  const back = findPrerequisitePath(
    dependencies,
    dependency.dependentId,
    dependency.prerequisiteId
  );
  return back ? [dependency.prerequisiteId, ...back] : null;
}
