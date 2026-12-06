import { DrizzleService, type Database } from "./drizzle-service.server.js";
import {
  beatLearningGoals,
  courseVersions,
  learningGoals,
  lessons,
} from "../db/schema.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import { Effect } from "effect";
import { dropLoopsAfterRestore } from "./db-learning-goal-dependency-operations.server.js";
import { transactionalizeWrites } from "./with-db-transaction.server.js";
import {
  requireDraft,
  requireDraftForLearningGoal,
} from "./draft-guard.server.js";

const makeDbCall = <T>(fn: () => Promise<T>) => {
  return Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });
};

/**
 * Flatten a Learning Goal row's `beatLearningGoals` join rows into a plain
 * `beatIds` array — the Beats currently serving it. Read-only surface: this
 * is who serves the goal, not an editable link from this side under normal
 * operation (a Beat's Learning Goals are set from the Beat, via
 * BeatOperationsService) — {@link createLearningGoalOperations}'s `unlinkBeat`
 * is the one deliberate exception, a safety net for a dangling reference left
 * behind by a Beat that is already gone.
 *
 * Joins whose Beat is archived are dropped defensively: a Beat is never
 * hard-deleted, only flagged (see `deleteBeat` in
 * db-beat-operations.server.ts, which also deletes its `beatLearningGoals`
 * rows outright) — this filter is the belt to that suspenders, in case a join
 * row is ever left behind some other way.
 */
const withBeatIds = <
  T extends {
    beatLearningGoals: { beatId: string; beat: { archived: boolean } | null }[];
  },
>(
  row: T
) => {
  const { beatLearningGoals: joins, ...rest } = row;
  return {
    ...rest,
    beatIds: joins
      .filter((j) => j.beat?.archived === false)
      .map((j) => j.beatId),
  };
};

export interface RestoredLearningGoal {
  id: string;
  repoVersionId: string;
  lessonId: string | null;
  title: string;
  description?: string;
  priority: number;
}

export interface LearningGoalFields {
  title?: string;
  description?: string;
  priority?: number;
}

/** Drop undefined keys so a partial patch only touches the fields provided. */
const pruneLearningGoalFields = (
  fields: LearningGoalFields
): Record<string, string | number> => {
  const set: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) set[key] = value;
  }
  return set;
};

/**
 * Order value that places a goal before `beforeLearningGoalId` among
 * `siblings` (the goals sharing its Lesson, or sharing having none, sorted
 * ascending by `order`, with any goal being repositioned already excluded).
 * `null` appends after every goal in the Draft: order runs across the whole
 * Course, so a goal appended to one Lesson still reads after every other.
 * A plain float midpoint, same as Section's and Lesson's own `order` column.
 */
const computeOrder = (
  siblings: readonly { id: string; order: number }[],
  everyGoal: readonly { order: number }[],
  beforeLearningGoalId: string | null
): number | "not-found" => {
  if (beforeLearningGoalId === null) {
    return Math.max(0, ...everyGoal.map((g) => g.order)) + 1;
  }
  const idx = siblings.findIndex((g) => g.id === beforeLearningGoalId);
  if (idx === -1) {
    return "not-found";
  }
  const anchor = siblings[idx]!;
  const prev = siblings[idx - 1];
  return prev ? (prev.order + anchor.order) / 2 : anchor.order - 1;
};

const goalColumns = {
  id: true,
  repoVersionId: true,
  lessonId: true,
  title: true,
  description: true,
  priority: true,
  createdAt: true,
  order: true,
  archived: true,
} as const;

const goalWith = {
  lesson: { columns: { sectionId: true } },
  beatLearningGoals: {
    columns: { beatId: true },
    with: { beat: { columns: { archived: true } } },
  },
} as const;

const withDerivedSection = <
  T extends {
    lesson: { sectionId: string } | null;
    beatLearningGoals: { beatId: string; beat: { archived: boolean } | null }[];
  },
>(
  row: T
) => {
  const { lesson, ...rest } = row;
  return withBeatIds({ ...rest, sectionId: lesson?.sectionId ?? null });
};

const createLearningGoalOperations = (db: Database) => {
  const listWhere = (where: SQL | undefined) =>
    makeDbCall(() =>
      db.query.learningGoals.findMany({
        columns: goalColumns,
        where: and(where, eq(learningGoals.archived, false)),
        orderBy: [asc(learningGoals.order), asc(learningGoals.id)],
        with: goalWith,
      })
    ).pipe(Effect.map((rows) => rows.map(withDerivedSection)));

  const listLearningGoalsByVersionId = (versionId: string) =>
    listWhere(eq(learningGoals.repoVersionId, versionId));

  const listLearningGoalsByLessonId = (lessonId: string) =>
    listWhere(eq(learningGoals.lessonId, lessonId));

  const listLearningGoalsBySectionId = (sectionId: string) =>
    Effect.gen(function* () {
      const sectionLessons = yield* makeDbCall(() =>
        db.query.lessons.findMany({
          where: and(
            eq(lessons.sectionId, sectionId),
            eq(lessons.archived, false)
          ),
          columns: { id: true },
          orderBy: [asc(lessons.order), asc(lessons.id)],
        })
      );
      if (sectionLessons.length === 0) return [];
      const goals = yield* listWhere(
        inArray(
          learningGoals.lessonId,
          sectionLessons.map((l) => l.id)
        )
      );
      const lessonOrder = new Map(sectionLessons.map((l, i) => [l.id, i]));
      return goals.toSorted(
        (a, b) =>
          (lessonOrder.get(a.lessonId ?? "") ?? 0) -
          (lessonOrder.get(b.lessonId ?? "") ?? 0)
      );
    });

  const requireLearningGoal = (id: string) =>
    Effect.gen(function* () {
      const row = yield* makeDbCall(() =>
        db.query.learningGoals.findFirst({
          columns: goalColumns,
          where: eq(learningGoals.id, id),
          with: goalWith,
        })
      );
      if (!row) {
        return yield* new NotFoundError({
          type: "learningGoal",
          params: { id },
        });
      }
      return withDerivedSection(row);
    });

  const ownerOf = (goal: { id: string; repoVersionId: string | null }) =>
    goal.repoVersionId === null
      ? Effect.fail(
          new NotFoundError({
            type: "version",
            params: { learningGoalId: goal.id },
          })
        )
      : Effect.succeed(goal.repoVersionId);

  const isLiveLessonOf = (lessonId: string, versionId: string) =>
    makeDbCall(() =>
      db.query.lessons.findFirst({
        where: eq(lessons.id, lessonId),
        columns: { archived: true },
        with: {
          section: { columns: { repoVersionId: true, archivedAt: true } },
        },
      })
    ).pipe(
      Effect.map(
        (lesson) =>
          lesson !== undefined &&
          !lesson.archived &&
          lesson.section.archivedAt === null &&
          lesson.section.repoVersionId === versionId
      )
    );

  const requireLiveLessonOf = (lessonId: string, versionId: string) =>
    Effect.gen(function* () {
      if (yield* isLiveLessonOf(lessonId, versionId)) return;
      return yield* new NotFoundError({
        type: "lesson",
        params: { id: lessonId },
      });
    });

  const siblingsOf = (versionId: string, lessonId: string | null) =>
    listLearningGoalsByVersionId(versionId).pipe(
      Effect.map((goals) => ({
        every: goals,
        siblings: goals.filter((g) => g.lessonId === lessonId),
      }))
    );

  /**
   * Create a Learning Goal in a Draft — the statement of what a learner
   * should come away knowing, planned before the Lessons and Videos that
   * teach it. It belongs to the Draft and, when `lessonId` is given, to that
   * Lesson, which must be a live Lesson of the same Draft. `title` defaults
   * empty, `priority` defaults 2 (the column default), matching Lesson's
   * triage convention (lower sorts first). `beforeLearningGoalId` anchors
   * the new goal immediately before that one, among the goals sharing its
   * Lesson; `null`/absent appends after every goal in the Draft (see
   * {@link computeOrder}). `options.id` names the new row, for a caller (the
   * Planning Diagram) that has already shown it under that id.
   */
  const createLearningGoal = Effect.fn("createLearningGoal")(function* (
    versionId: string,
    lessonId: string | null = null,
    fields: LearningGoalFields = {},
    beforeLearningGoalId: string | null = null,
    options: { id?: string } = {}
  ) {
    yield* requireDraft(db, versionId);
    const version = yield* makeDbCall(() =>
      db.query.courseVersions.findFirst({
        where: eq(courseVersions.id, versionId),
        columns: { id: true },
      })
    );
    if (!version) {
      return yield* new NotFoundError({
        type: "version",
        params: { id: versionId },
      });
    }
    if (lessonId !== null) yield* requireLiveLessonOf(lessonId, versionId);

    const { every, siblings } = yield* siblingsOf(versionId, lessonId);
    const order = computeOrder(siblings, every, beforeLearningGoalId);
    if (order === "not-found") {
      return yield* new NotFoundError({
        type: "learningGoal",
        params: { id: beforeLearningGoalId },
      });
    }

    const [created] = yield* makeDbCall(() =>
      db
        .insert(learningGoals)
        .values({
          ...(options.id !== undefined && { id: options.id }),
          repoVersionId: versionId,
          lessonId,
          order,
          ...pruneLearningGoalFields(fields),
        })
        .returning({ id: learningGoals.id })
    );

    if (!created) {
      return yield* new UnknownDBServiceError({
        cause: "No learning goal was returned from the database",
      });
    }

    return yield* requireLearningGoal(created.id);
  });

  /**
   * Patch a Learning Goal's title / description / priority. Undefined fields
   * are left untouched (see {@link pruneLearningGoalFields}) — this is the
   * one write both "edit" and "right-click rename" route through.
   */
  const updateLearningGoal = Effect.fn("updateLearningGoal")(function* (
    id: string,
    fields: LearningGoalFields
  ) {
    yield* requireDraftForLearningGoal(db, id);
    const set = pruneLearningGoalFields(fields);

    yield* makeDbCall(() =>
      db.update(learningGoals).set(set).where(eq(learningGoals.id, id))
    );
    return yield* requireLearningGoal(id);
  });

  /**
   * Put a Learning Goal in a Lesson, or take it out of every Lesson with
   * `null`. The Lesson must be a live Lesson of the goal's own Draft.
   * Idempotent: setting the Lesson it already has changes nothing. The goal
   * keeps its place in the Course's goal order.
   */
  const setLearningGoalLesson = Effect.fn("setLearningGoalLesson")(function* (
    id: string,
    lessonId: string | null
  ) {
    yield* requireDraftForLearningGoal(db, id);
    const current = yield* requireLearningGoal(id);
    if (current.lessonId === lessonId) return current;
    if (lessonId !== null) {
      yield* requireLiveLessonOf(lessonId, yield* ownerOf(current));
    }
    yield* makeDbCall(() =>
      db.update(learningGoals).set({ lessonId }).where(eq(learningGoals.id, id))
    );
    return yield* requireLearningGoal(id);
  });

  /**
   * Reorder a Learning Goal among the goals that share its Lesson (or share
   * having none). `beforeLearningGoalId === null` moves it after every goal
   * in the Draft (see {@link computeOrder}, shared with
   * {@link createLearningGoal}).
   */
  const moveLearningGoal = Effect.fn("moveLearningGoal")(function* (
    id: string,
    beforeLearningGoalId: string | null
  ) {
    yield* requireDraftForLearningGoal(db, id);
    const current = yield* requireLearningGoal(id);

    const { every, siblings } = yield* siblingsOf(
      yield* ownerOf(current),
      current.lessonId
    );
    const order = computeOrder(
      siblings.filter((g) => g.id !== id),
      every.filter((g) => g.id !== id),
      beforeLearningGoalId
    );
    if (order === "not-found") {
      return yield* new NotFoundError({
        type: "learningGoal",
        params: { id: beforeLearningGoalId },
      });
    }

    yield* makeDbCall(() =>
      db.update(learningGoals).set({ order }).where(eq(learningGoals.id, id))
    );
    return yield* requireLearningGoal(id);
  });

  const restoreLearningGoal = Effect.fn("restoreLearningGoal")(function* (
    goal: RestoredLearningGoal
  ) {
    const row = yield* makeDbCall(() =>
      db.query.learningGoals.findFirst({
        where: eq(learningGoals.id, goal.id),
        columns: { archived: true, repoVersionId: true, lessonId: true },
      })
    );
    const keepIfLive = (versionId: string, lessonId: string | null) =>
      lessonId === null
        ? Effect.succeed(null)
        : isLiveLessonOf(lessonId, versionId).pipe(
            Effect.map((live) => (live ? lessonId : null))
          );
    if (!row) {
      const created = yield* createLearningGoal(
        goal.repoVersionId,
        yield* keepIfLive(goal.repoVersionId, goal.lessonId),
        {
          title: goal.title,
          description: goal.description,
          priority: goal.priority,
        },
        null,
        { id: goal.id }
      );
      const refusedLoops: string[][] = [];
      return { ...created, refusedLoops };
    }
    yield* requireDraftForLearningGoal(db, goal.id);
    if (row.archived) {
      const versionId = row.repoVersionId ?? goal.repoVersionId;
      const { every } = yield* siblingsOf(versionId, null);
      const order = Math.max(0, ...every.map((g) => g.order)) + 1;
      const lessonId = yield* keepIfLive(versionId, row.lessonId);
      yield* makeDbCall(() =>
        db
          .update(learningGoals)
          .set({ archived: false, order, lessonId })
          .where(eq(learningGoals.id, goal.id))
      );
    }
    const refusedLoops: string[][] = row.archived
      ? yield* dropLoopsAfterRestore(db, goal.id)
      : [];
    const restored = yield* requireLearningGoal(goal.id);
    return { ...restored, refusedLoops };
  });

  /**
   * Archive a Learning Goal. Also removes its `beatLearningGoals` join rows,
   * the same cascade `deleteBeat` does from the Beat side in
   * db-beat-operations.server.ts — a Learning Goal is never hard-deleted,
   * only flagged, so without this the join row would otherwise survive it
   * indefinitely (a Beat's `learningGoalIds` filters archived Learning Goals
   * out defensively too — see `withLearningGoalIds` — but cleaning the join
   * table here means that filter is a backstop, not the only thing standing
   * between a deleted row and a live id list).
   */
  const deleteLearningGoal = Effect.fn("deleteLearningGoal")(function* (
    id: string
  ) {
    yield* requireDraftForLearningGoal(db, id);
    yield* makeDbCall(() =>
      db
        .update(learningGoals)
        .set({ archived: true })
        .where(eq(learningGoals.id, id))
    );
    yield* makeDbCall(() =>
      db
        .delete(beatLearningGoals)
        .where(eq(beatLearningGoals.learningGoalId, id))
    );
    return { success: true as const };
  });

  /**
   * Remove one Beat's link to this Learning Goal — a single-link "undo",
   * distinct from {@link createBeatOperations}'s `setBeatLearningGoals`
   * (which replaces a Beat's FULL set from the Beat side). This is the
   * deliberate exception to `withBeatIds`'s "read-only from this side"
   * rule: it exists as a safety net for exactly the case that motivated it —
   * a Beat already deleted, leaving a `beatId` in this Learning Goal's
   * `beatIds` that the Beat side can no longer reach (`beat update
   * --learning-goal` requires an ACTIVE Beat). Idempotent: unlinking a Beat
   * that was never linked (or already unlinked) is not an error.
   */
  const unlinkBeat = Effect.fn("unlinkBeat")(function* (
    id: string,
    beatId: string
  ) {
    yield* requireDraftForLearningGoal(db, id);
    yield* requireLearningGoal(id);
    yield* makeDbCall(() =>
      db
        .delete(beatLearningGoals)
        .where(
          and(
            eq(beatLearningGoals.learningGoalId, id),
            eq(beatLearningGoals.beatId, beatId)
          )
        )
    );
    return yield* requireLearningGoal(id);
  });

  return {
    listLearningGoalsByVersionId,
    listLearningGoalsByLessonId,
    listLearningGoalsBySectionId,
    getLearningGoalById: requireLearningGoal,
    createLearningGoal,
    updateLearningGoal,
    setLearningGoalLesson,
    moveLearningGoal,
    restoreLearningGoal,
    unlinkBeat,
    deleteLearningGoal,
  };
};

export class LearningGoalOperationsService extends Effect.Service<LearningGoalOperationsService>()(
  "LearningGoalOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return transactionalizeWrites(db, createLearningGoalOperations, [
        "createLearningGoal",
        "updateLearningGoal",
        "setLearningGoalLesson",
        "moveLearningGoal",
        "restoreLearningGoal",
        "unlinkBeat",
        "deleteLearningGoal",
      ]);
    }),
  }
) {}
