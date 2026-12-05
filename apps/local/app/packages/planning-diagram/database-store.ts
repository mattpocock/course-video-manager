import {
  closesLoop,
  createInMemoryPlanningStore,
  type DeletedGoalRecord,
  type LearningGoalDependency,
  type PlanningGoal,
  type PlanningSeed,
  type PlanningSnapshot,
  type PlanningState,
  type PlanningStore,
} from "./store";
import { syncPlanningStoreAcrossTabs, type PlanningSlot } from "./tab-sync";

/** What the database says a Course's goals are: its Sections and live goals. */
export type PlanningGoalList = Pick<PlanningState, "sections" | "goals">;

/** One goal edit, as the database is asked to make it. */
export type GoalWrite =
  | { type: "create"; goal: PlanningGoal }
  | { type: "rename"; goalId: string; title: string }
  | { type: "move"; goalId: string; sectionId: string }
  | { type: "set-priority"; goalId: string; priority: number }
  | { type: "delete"; goalId: string }
  | { type: "restore"; goal: PlanningGoal };

/** Made, or refused with the message to show (the goal changed elsewhere). */
export type GoalWriteAnswer = { ok: true } | { ok: false; refused: string };

/**
 * Where goal edits are saved: the route's action in the app. Rejects when the
 * write failed for any other reason (offline, a server error).
 */
export interface GoalDatabase {
  write(write: GoalWrite): Promise<GoalWriteAnswer>;
}

export interface DatabasePlanningStore extends PlanningStore {
  /**
   * Takes the database's goals as the truth (on a revalidation). Local
   * dependencies on a goal that is gone wait for it to come back.
   */
  adoptGoals(goals: PlanningGoalList): void;
  /** Hears other tabs' writes until the returned function is called. */
  listen(): () => void;
  /** Resolves once every goal edit sent so far has been answered. */
  settled(): Promise<void>;
}

export interface DatabasePlanningStoreOptions {
  /** The database's goals, plus the dependencies to start a new browser on. */
  seed: PlanningSeed;
  /** Where this browser's tabs share dependencies and deleted goals. */
  slot: PlanningSlot;
  tabId: string;
  newId: () => string;
  database: GoalDatabase;
  /** The database refused an edit; `message` says why. */
  onRefused: (message: string) => void;
  /** An edit failed to reach the database. */
  onFailed: (error: unknown) => void;
  /** Asks for the database's goals again, to arrive through `adoptGoals`. */
  revalidate: () => void;
}

const sameDependency = (a: LearningGoalDependency, b: LearningGoalDependency) =>
  a.prerequisiteId === b.prerequisiteId && a.dependentId === b.dependentId;

/**
 * `current` with the database's Sections and goals in place of its own.
 * A dependency naming a goal the database no longer has is parked on that
 * goal's deleted record, and comes back when the goal does (unless it would
 * now close a loop).
 */
export function withDatabaseGoals(
  current: PlanningSnapshot,
  database: PlanningGoalList
): PlanningSnapshot {
  const live = new Set(database.goals.map((goal) => goal.id));
  const deleted = new Map<string, DeletedGoalRecord>(
    current.deleted.map((record) => [record.goal.id, record])
  );
  const park = (goalId: string, dependency: LearningGoalDependency | null) => {
    const goal =
      current.state.goals.find((g) => g.id === goalId) ??
      deleted.get(goalId)?.goal;
    if (!goal) return;
    const record = deleted.get(goalId) ?? { goal, dependencies: [] };
    if (
      !dependency ||
      record.dependencies.some((d) => sameDependency(d, dependency))
    ) {
      deleted.set(goalId, record);
      return;
    }
    deleted.set(goalId, {
      ...record,
      dependencies: [...record.dependencies, dependency],
    });
  };

  let dependencies: LearningGoalDependency[] = [];
  for (const dependency of current.state.dependencies) {
    const ends = [dependency.prerequisiteId, dependency.dependentId];
    if (ends.every((id) => live.has(id))) {
      dependencies.push(dependency);
      continue;
    }
    for (const id of ends) if (!live.has(id)) park(id, dependency);
  }
  for (const goal of current.state.goals) {
    if (!live.has(goal.id)) park(goal.id, null);
  }
  for (const [goalId, record] of deleted) {
    if (!live.has(goalId)) continue;
    deleted.delete(goalId);
    for (const dependency of record.dependencies) {
      const ends = [dependency.prerequisiteId, dependency.dependentId];
      if (!ends.every((id) => live.has(id))) continue;
      if (dependencies.some((d) => sameDependency(d, dependency))) continue;
      if (closesLoop(dependencies, dependency)) continue;
      dependencies = [...dependencies, dependency];
    }
  }
  return {
    state: {
      sections: database.sections,
      goals: database.goals,
      dependencies,
    },
    deleted: [...deleted.values()],
  };
}

/**
 * The Planning Diagram's PlanningStore: goals come from the database, and
 * dependencies (with the goals deleted on this browser, for undo) stay in
 * this browser's tabs, until dependencies move into the database too.
 *
 * A goal edit answers at once, from memory, and is then sent to the
 * database, one at a time in the order made. A refused or failed edit is
 * reported and the goals read again, so the canvas shows the database's
 * truth (with its drift warnings) rather than the edit. A read that lands
 * while edits are on their way is held off, and asked for again once they
 * are answered, so it can't undo an edit it predates.
 */
export function createDatabasePlanningStore(
  options: DatabasePlanningStoreOptions
): DatabasePlanningStore {
  const tabs = syncPlanningStoreAcrossTabs(
    createInMemoryPlanningStore(options.seed, { newId: options.newId }),
    options.slot,
    { tabId: options.tabId }
  );
  const adopt = (goals: PlanningGoalList) =>
    tabs.update((current) => withDatabaseGoals(current, goals));
  adopt(options.seed);

  let queue = Promise.resolve();
  let sending = 0;
  let readWhileSending = false;
  const send = (write: GoalWrite) => {
    sending += 1;
    queue = queue
      .then(() => options.database.write(write))
      .then(
        (answer) => {
          if (answer.ok) return;
          options.onRefused(answer.refused);
          options.revalidate();
        },
        (error: unknown) => {
          options.onFailed(error);
          options.revalidate();
        }
      )
      .finally(() => {
        sending -= 1;
        if (sending > 0 || !readWhileSending) return;
        readWhileSending = false;
        options.revalidate();
      });
  };
  const goal = (goalId: string) =>
    tabs.getState().goals.find((g) => g.id === goalId);

  return {
    getState: () => tabs.getState(),
    subscribe: (listener) => tabs.subscribe(listener),
    addGoal(input) {
      const result = tabs.addGoal(input);
      if (result.ok) send({ type: "create", goal: result.goal });
      return result;
    },
    renameGoal(goalId, title) {
      const result = tabs.renameGoal(goalId, title);
      if (result.ok) send({ type: "rename", goalId, title });
      return result;
    },
    moveGoal(goalId, sectionId) {
      const result = tabs.moveGoal(goalId, sectionId);
      if (result.ok) send({ type: "move", goalId, sectionId });
      return result;
    },
    setGoalPriority(goalId, priority) {
      const result = tabs.setGoalPriority(goalId, priority);
      if (result.ok) send({ type: "set-priority", goalId, priority });
      return result;
    },
    deleteGoal(goalId) {
      const result = tabs.deleteGoal(goalId);
      if (result.ok) send({ type: "delete", goalId });
      return result;
    },
    restoreGoal(fallback) {
      const existed = goal(fallback.id) !== undefined;
      const result = tabs.restoreGoal(fallback);
      const restored = goal(fallback.id);
      if (result.ok && !existed && restored) {
        send({ type: "restore", goal: restored });
      }
      return result;
    },
    addDependency: tabs.addDependency,
    removeDependency: tabs.removeDependency,
    adoptGoals(goals) {
      if (sending > 0) {
        readWhileSending = true;
        return;
      }
      adopt(goals);
    },
    listen: () => tabs.listen(),
    settled: () => queue,
  };
}
