import { DrizzleService, type Database } from "./drizzle-service.server.js";
import {
  learningGoalDependencies,
  learningGoals,
  lessons,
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
import { recordEdit } from "./edit-log.server.js";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export interface DependencyGoal {
  id: string;
  title: string;
  priority: number;
  sectionId: string | null;
}

export interface GraphGoal extends DependencyGoal {
  lessonId: string | null;
  sectionTitle: string | null;
}

export interface GraphLesson {
  id: string;
  title: string;
  sectionId: string;
  order: number;
}

export interface GoalDependencyEdge {
  dependentId: string;
  prerequisiteId: string;
}

export interface VersionGraph {
  lessons: GraphLesson[];
  goals: GraphGoal[];
  dependencies: GoalDependencyEdge[];
}

export interface GoalDependencies {
  id: string;
  dependencies: DependencyGoal[];
  dependents: DependencyGoal[];
}

const isLive = (goal: { archived: boolean }) => !goal.archived;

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
          versionId: learningGoals.commitId,
        })
        .from(learningGoals)
        .where(eq(learningGoals.id, id))
    ).pipe(
      Effect.flatMap(([row]) =>
        row?.versionId
          ? Effect.succeed({ ...row, versionId: row.versionId })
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
          sectionId: lessons.sectionId,
        })
        .from(learningGoalDependencies)
        .innerJoin(learningGoals, eq(learningGoals.id, far))
        .leftJoin(lessons, eq(lessons.id, learningGoals.lessonId))
        .where(and(eq(near, id), eq(learningGoals.archived, false)))
        .orderBy(asc(learningGoals.order), asc(learningGoals.id))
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
    const prerequisite = alias(learningGoals, "prerequisite");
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
          prerequisite,
          eq(prerequisite.id, learningGoalDependencies.prerequisiteId)
        )
        .where(
          and(
            eq(dependent.commitId, versionId),
            eq(dependent.archived, false),
            eq(prerequisite.commitId, versionId),
            eq(prerequisite.archived, false)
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
      yield* recordEdit(db, {
        kind: "learning-goal-dependency",
        id: dependentId,
        action: "create",
      });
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
    const removed = yield* makeDbCall(() =>
      db
        .delete(learningGoalDependencies)
        .where(
          and(
            eq(learningGoalDependencies.dependentId, dependentId),
            eq(learningGoalDependencies.prerequisiteId, prerequisiteId)
          )
        )
        .returning({ dependentId: learningGoalDependencies.dependentId })
    );
    if (removed.length > 0) {
      yield* recordEdit(db, {
        kind: "learning-goal-dependency",
        id: dependentId,
        action: "delete",
      });
    }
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
          lessonId: learningGoals.lessonId,
          sectionId: sections.id,
          sectionTitle: sections.title,
        })
        .from(learningGoals)
        .leftJoin(lessons, eq(lessons.id, learningGoals.lessonId))
        .leftJoin(sections, eq(sections.id, lessons.sectionId))
        .where(
          and(
            eq(learningGoals.commitId, versionId),
            eq(learningGoals.archived, false)
          )
        )
        .orderBy(asc(learningGoals.order), asc(learningGoals.id))
    );
    const liveLessons = yield* makeDbCall(() =>
      db
        .select({
          id: lessons.id,
          title: lessons.title,
          sectionId: lessons.sectionId,
          order: lessons.order,
        })
        .from(lessons)
        .innerJoin(sections, eq(sections.id, lessons.sectionId))
        .where(
          and(
            eq(sections.commitId, versionId),
            isNull(sections.archivedAt),
            eq(lessons.archived, false)
          )
        )
        .orderBy(
          asc(sections.order),
          asc(sections.id),
          asc(lessons.order),
          asc(lessons.id)
        )
    );
    const dependencies = yield* liveDependenciesIn(versionId);
    const graph: VersionGraph = {
      lessons: liveLessons,
      goals,
      dependencies,
    };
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

  const swapLearningGoals = Effect.fn("swapLearningGoals")(function* (
    aId: string,
    bId: string
  ) {
    const a = yield* goalRow(aId);
    const b = yield* goalRow(bId);
    yield* requireDraftForLearningGoal(db, aId);
    if (a.versionId !== b.versionId) {
      return yield* new LearningGoalDependencyCrossVersionError({
        dependentId: aId,
        prerequisiteId: bId,
      });
    }
    for (const goal of [a, b]) {
      if (!isLive(goal)) {
        return yield* new LearningGoalArchivedError({
          learningGoalId: goal.id,
        });
      }
    }
    if (aId === bId) return;
    const places = yield* makeDbCall(() =>
      db
        .select({
          id: learningGoals.id,
          lessonId: learningGoals.lessonId,
          order: learningGoals.order,
        })
        .from(learningGoals)
        .where(or(eq(learningGoals.id, aId), eq(learningGoals.id, bId)))
    );
    const placeOf = (id: string) => places.find((p) => p.id === id);
    for (const [id, other] of [
      [aId, bId],
      [bId, aId],
    ] as const) {
      const theirs = placeOf(other);
      if (!theirs) continue;
      yield* makeDbCall(() =>
        db
          .update(learningGoals)
          .set({ lessonId: theirs.lessonId, order: theirs.order })
          .where(eq(learningGoals.id, id))
      );
      yield* recordEdit(db, { kind: "learning-goal", id, action: "move" });
    }
    const touching = or(
      eq(learningGoalDependencies.dependentId, aId),
      eq(learningGoalDependencies.prerequisiteId, aId),
      eq(learningGoalDependencies.dependentId, bId),
      eq(learningGoalDependencies.prerequisiteId, bId)
    );
    const own = yield* makeDbCall(() =>
      db
        .select({
          dependentId: learningGoalDependencies.dependentId,
          prerequisiteId: learningGoalDependencies.prerequisiteId,
        })
        .from(learningGoalDependencies)
        .where(touching)
    );
    const swapped = (id: string) => (id === aId ? bId : id === bId ? aId : id);
    const keyOf = (d: GoalDependencyEdge) =>
      `${d.prerequisiteId}\u0000${d.dependentId}`;
    const after = own.map((d) => ({
      dependentId: swapped(d.dependentId),
      prerequisiteId: swapped(d.prerequisiteId),
    }));
    const beforeKeys = new Set(own.map(keyOf));
    const afterKeys = new Set(after.map(keyOf));
    const removed = own.filter((d) => !afterKeys.has(keyOf(d)));
    const added = after.filter((d) => !beforeKeys.has(keyOf(d)));
    for (const d of removed) {
      yield* makeDbCall(() =>
        db
          .delete(learningGoalDependencies)
          .where(
            and(
              eq(learningGoalDependencies.dependentId, d.dependentId),
              eq(learningGoalDependencies.prerequisiteId, d.prerequisiteId)
            )
          )
      );
    }
    if (added.length > 0) {
      yield* makeDbCall(() =>
        db.insert(learningGoalDependencies).values(added)
      );
    }
    for (const [edges, action] of [
      [removed, "delete"],
      [added, "create"],
    ] as const) {
      for (const id of new Set(edges.map((d) => d.dependentId))) {
        yield* recordEdit(db, { kind: "learning-goal-dependency", id, action });
      }
    }
  });

  return {
    listDependencies,
    getVersionGraph,
    addDependency,
    removeDependency,
    swapLearningGoals,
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
        "swapLearningGoals",
      ]);
    }),
  }
) {}
