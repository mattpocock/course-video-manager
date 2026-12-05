import { DrizzleService, type Database } from "./drizzle-service.server.js";
import {
  learningGoalDependencies,
  learningGoals,
  sections,
} from "../db/schema.js";
import {
  LearningGoalArchivedError,
  LearningGoalDependencyCrossVersionError,
  LearningGoalDependencyLoopError,
  LearningGoalSelfDependencyError,
  NotFoundError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import { and, asc, eq, isNull, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import { requireDraftForLearningGoal } from "./draft-guard.server.js";
import { transactionalizeWrites } from "./with-db-transaction.server.js";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export interface DependencyGoal {
  id: string;
  title: string;
  priority: number;
  sectionId: string;
}

export interface GraphGoal extends DependencyGoal {
  sectionTitle: string;
}

export interface GoalDependencyEdge {
  dependentId: string;
  prerequisiteId: string;
}

export interface VersionGraph {
  goals: GraphGoal[];
  dependencies: GoalDependencyEdge[];
}

export interface GoalDependencies {
  id: string;
  dependencies: DependencyGoal[];
  dependents: DependencyGoal[];
}

const isLive = (goal: { archived: boolean; archivedAt: Date | null }) =>
  !goal.archived && goal.archivedAt === null;

const pathAlong = (
  edges: ReadonlyArray<{ dependentId: string; prerequisiteId: string }>,
  fromId: string,
  toId: string
): string[] | null => {
  const next = new Map<string, string[]>();
  for (const { prerequisiteId, dependentId } of edges) {
    next.set(prerequisiteId, [
      ...(next.get(prerequisiteId) ?? []),
      dependentId,
    ]);
  }
  const cameFrom = new Map<string, string | null>([[fromId, null]]);
  const queue = [fromId];
  for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
    if (at === toId) {
      const path: string[] = [];
      for (let step: string | null = at; step !== null;) {
        path.unshift(step);
        step = cameFrom.get(step) ?? null;
      }
      return path;
    }
    for (const neighbour of next.get(at) ?? []) {
      if (cameFrom.has(neighbour)) continue;
      cameFrom.set(neighbour, at);
      queue.push(neighbour);
    }
  }
  return null;
};

const createLearningGoalDependencyOperations = (db: Database) => {
  const goalRow = (id: string) =>
    makeDbCall(() =>
      db
        .select({
          id: learningGoals.id,
          archived: learningGoals.archived,
          archivedAt: sections.archivedAt,
          versionId: sections.repoVersionId,
        })
        .from(learningGoals)
        .innerJoin(sections, eq(sections.id, learningGoals.sectionId))
        .where(eq(learningGoals.id, id))
    ).pipe(
      Effect.flatMap(([row]) =>
        row
          ? Effect.succeed(row)
          : new NotFoundError({ type: "learningGoal", params: { id } })
      )
    );

  const neighbours = (id: string, direction: "dependencies" | "dependents") => {
    const [near, far] =
      direction === "dependencies"
        ? [
            learningGoalDependencies.dependentId,
            learningGoalDependencies.prerequisiteId,
          ]
        : [
            learningGoalDependencies.prerequisiteId,
            learningGoalDependencies.dependentId,
          ];
    return makeDbCall(() =>
      db
        .select({
          id: learningGoals.id,
          title: learningGoals.title,
          priority: learningGoals.priority,
          sectionId: learningGoals.sectionId,
        })
        .from(learningGoalDependencies)
        .innerJoin(learningGoals, eq(learningGoals.id, far))
        .innerJoin(sections, eq(sections.id, learningGoals.sectionId))
        .where(
          and(
            eq(near, id),
            eq(learningGoals.archived, false),
            isNull(sections.archivedAt)
          )
        )
        .orderBy(asc(sections.order), asc(learningGoals.order))
    );
  };

  const listDependencies = Effect.fn("listDependencies")(function* (
    id: string
  ) {
    const goal = yield* goalRow(id);
    if (!isLive(goal)) {
      const none: GoalDependencies = { id, dependencies: [], dependents: [] };
      return none;
    }
    const dependencies = yield* neighbours(id, "dependencies");
    const dependents = yield* neighbours(id, "dependents");
    const found: GoalDependencies = { id, dependencies, dependents };
    return found;
  });

  const liveDependenciesIn = (versionId: string) => {
    const dependent = alias(learningGoals, "dependent");
    const dependentSection = alias(sections, "dependent_section");
    const prerequisite = alias(learningGoals, "prerequisite");
    const prerequisiteSection = alias(sections, "prerequisite_section");
    return makeDbCall(() =>
      db
        .select({
          dependentId: learningGoalDependencies.dependentId,
          prerequisiteId: learningGoalDependencies.prerequisiteId,
        })
        .from(learningGoalDependencies)
        .innerJoin(
          dependent,
          eq(dependent.id, learningGoalDependencies.dependentId)
        )
        .innerJoin(
          dependentSection,
          eq(dependentSection.id, dependent.sectionId)
        )
        .innerJoin(
          prerequisite,
          eq(prerequisite.id, learningGoalDependencies.prerequisiteId)
        )
        .innerJoin(
          prerequisiteSection,
          eq(prerequisiteSection.id, prerequisite.sectionId)
        )
        .where(
          and(
            eq(dependentSection.repoVersionId, versionId),
            eq(dependent.archived, false),
            isNull(dependentSection.archivedAt),
            eq(prerequisite.archived, false),
            isNull(prerequisiteSection.archivedAt)
          )
        )
    );
  };

  const addDependency = Effect.fn("addDependency")(function* (
    dependentId: string,
    prerequisiteId: string
  ) {
    if (dependentId === prerequisiteId) {
      return yield* new LearningGoalSelfDependencyError({
        learningGoalId: dependentId,
      });
    }
    const dependent = yield* goalRow(dependentId);
    const prerequisite = yield* goalRow(prerequisiteId);
    yield* requireDraftForLearningGoal(db, dependentId);
    if (dependent.versionId !== prerequisite.versionId) {
      return yield* new LearningGoalDependencyCrossVersionError({
        dependentId,
        prerequisiteId,
      });
    }
    for (const goal of [dependent, prerequisite]) {
      if (!isLive(goal)) {
        return yield* new LearningGoalArchivedError({
          learningGoalId: goal.id,
        });
      }
    }

    const live = yield* liveDependenciesIn(dependent.versionId);
    const exists = live.some(
      (d) =>
        d.dependentId === dependentId && d.prerequisiteId === prerequisiteId
    );
    if (!exists) {
      const back = pathAlong(live, dependentId, prerequisiteId);
      if (back) {
        return yield* new LearningGoalDependencyLoopError({
          dependentId,
          prerequisiteId,
          loop: [prerequisiteId, ...back],
        });
      }
      yield* makeDbCall(() =>
        db
          .insert(learningGoalDependencies)
          .values({ dependentId, prerequisiteId })
          .onConflictDoNothing()
      );
    }
    return yield* listDependencies(dependentId);
  });

  const removeDependency = Effect.fn("removeDependency")(function* (
    dependentId: string,
    prerequisiteId: string
  ) {
    yield* goalRow(dependentId);
    yield* goalRow(prerequisiteId);
    yield* requireDraftForLearningGoal(db, dependentId);
    yield* makeDbCall(() =>
      db
        .delete(learningGoalDependencies)
        .where(
          and(
            eq(learningGoalDependencies.dependentId, dependentId),
            eq(learningGoalDependencies.prerequisiteId, prerequisiteId)
          )
        )
    );
    return yield* listDependencies(dependentId);
  });

  const getVersionGraph = Effect.fn("getVersionGraph")(function* (
    versionId: string
  ) {
    const goals = yield* makeDbCall(() =>
      db
        .select({
          id: learningGoals.id,
          title: learningGoals.title,
          priority: learningGoals.priority,
          sectionId: learningGoals.sectionId,
          sectionTitle: sections.title,
        })
        .from(learningGoals)
        .innerJoin(sections, eq(sections.id, learningGoals.sectionId))
        .where(
          and(
            eq(sections.repoVersionId, versionId),
            eq(learningGoals.archived, false),
            isNull(sections.archivedAt)
          )
        )
        .orderBy(
          asc(sections.order),
          asc(learningGoals.order),
          asc(learningGoals.id)
        )
    );
    const dependencies = yield* liveDependenciesIn(versionId);
    const graph: VersionGraph = { goals, dependencies };
    return graph;
  });

  const dropLoopsAfterRestore = Effect.fn("dropLoopsAfterRestore")(function* (
    goalId: string
  ) {
    const goal = yield* goalRow(goalId);
    const live = yield* liveDependenciesIn(goal.versionId);
    const touches = (d: GoalDependencyEdge) =>
      d.dependentId === goalId || d.prerequisiteId === goalId;
    const own = yield* makeDbCall(() =>
      db
        .select({
          dependentId: learningGoalDependencies.dependentId,
          prerequisiteId: learningGoalDependencies.prerequisiteId,
        })
        .from(learningGoalDependencies)
        .where(
          or(
            eq(learningGoalDependencies.dependentId, goalId),
            eq(learningGoalDependencies.prerequisiteId, goalId)
          )
        )
        .orderBy(
          asc(learningGoalDependencies.createdAt),
          asc(learningGoalDependencies.dependentId),
          asc(learningGoalDependencies.prerequisiteId)
        )
    );
    const liveOwn = own.filter((d) =>
      live.some(
        (l) =>
          l.dependentId === d.dependentId &&
          l.prerequisiteId === d.prerequisiteId
      )
    );
    const kept = live.filter((d) => !touches(d));
    const refusedLoops: string[][] = [];
    for (const dependency of liveOwn) {
      const back = pathAlong(
        kept,
        dependency.dependentId,
        dependency.prerequisiteId
      );
      if (back === null) {
        kept.push(dependency);
        continue;
      }
      refusedLoops.push([dependency.prerequisiteId, ...back]);
      yield* makeDbCall(() =>
        db
          .delete(learningGoalDependencies)
          .where(
            and(
              eq(learningGoalDependencies.dependentId, dependency.dependentId),
              eq(
                learningGoalDependencies.prerequisiteId,
                dependency.prerequisiteId
              )
            )
          )
      );
    }
    return refusedLoops;
  });

  return {
    listDependencies,
    getVersionGraph,
    addDependency,
    removeDependency,
    dropLoopsAfterRestore,
  };
};

export const dropLoopsAfterRestore = (db: Database, goalId: string) =>
  createLearningGoalDependencyOperations(db).dropLoopsAfterRestore(goalId);

const createDependencyServiceOperations = (db: Database) => {
  const { dropLoopsAfterRestore: _restoreOnly, ...operations } =
    createLearningGoalDependencyOperations(db);
  return operations;
};

export class LearningGoalDependencyOperationsService extends Effect.Service<LearningGoalDependencyOperationsService>()(
  "LearningGoalDependencyOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return transactionalizeWrites(db, createDependencyServiceOperations, [
        "addDependency",
        "removeDependency",
      ]);
    }),
  }
) {}
