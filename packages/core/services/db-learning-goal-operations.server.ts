import { DrizzleService, type Database } from "./drizzle-service.server.js";
import { beatLearningGoals, learningGoals, sections } from "../db/schema.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import { and, asc, eq } from "drizzle-orm";
import { Effect } from "effect";
import { dropLoopsAfterRestore } from "./db-learning-goal-dependency-operations.server.js";
import { transactionalizeWrites } from "./with-db-transaction.server.js";
import {
  requireDraftForLearningGoal,
  requireDraftForSection,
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
  sectionId: string;
  title: string;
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
 * Order value that places a row at the given anchor among `existing`
 * (already sorted ascending by `order`, with any row being repositioned
 * already excluded). `beforeLearningGoalId === null` appends to the end.
 * Shared by {@link createLearningGoalOperations}'s create and move — a plain
 * float midpoint, same as Section's and Lesson's own `order` column: a
 * Learning Goal reorders only within ONE Section (a move to another Section,
 * {@link createLearningGoalOperations}'s `moveLearningGoalToSection`, always
 * lands at its end), so there is no need for the fractional-indexing scheme
 * Beat uses to support cross-Video moves.
 */
const computeOrder = (
  existing: readonly { id: string; order: number }[],
  beforeLearningGoalId: string | null
): number | "not-found" => {
  if (beforeLearningGoalId === null) {
    return (existing.at(-1)?.order ?? 0) + 1;
  }
  const idx = existing.findIndex((g) => g.id === beforeLearningGoalId);
  if (idx === -1) {
    return "not-found";
  }
  const anchor = existing[idx]!;
  const prev = existing[idx - 1];
  return prev ? (prev.order + anchor.order) / 2 : anchor.order - 1;
};

const createLearningGoalOperations = (db: Database) => {
  /** Non-archived Learning Goals of a Section, sorted by their `order`. */
  const listLearningGoalsBySectionId = (sectionId: string) =>
    makeDbCall(() =>
      db.query.learningGoals.findMany({
        where: and(
          eq(learningGoals.sectionId, sectionId),
          eq(learningGoals.archived, false)
        ),
        orderBy: asc(learningGoals.order),
        with: {
          beatLearningGoals: {
            columns: { beatId: true },
            with: { beat: { columns: { archived: true } } },
          },
        },
      })
    ).pipe(
      Effect.map((rows) =>
        rows.map((row) => withBeatIds({ ...row, sectionId }))
      )
    );

  const requireLearningGoal = (id: string) =>
    Effect.gen(function* () {
      const row = yield* makeDbCall(() =>
        db.query.learningGoals.findFirst({
          where: eq(learningGoals.id, id),
          with: {
            beatLearningGoals: {
              columns: { beatId: true },
              with: { beat: { columns: { archived: true } } },
            },
          },
        })
      );
      if (!row) {
        return yield* new NotFoundError({
          type: "learningGoal",
          params: { id },
        });
      }
      return withBeatIds(row);
    });

  const sectionIdOf = (goal: { id: string; sectionId: string | null }) =>
    goal.sectionId === null
      ? Effect.fail(
          new NotFoundError({
            type: "section",
            params: { learningGoalId: goal.id },
          })
        )
      : Effect.succeed(goal.sectionId);

  /**
   * Create a Learning Goal in the Section's plan — the pre-Beat statement of
   * what a learner should come away knowing (Learning Goals -> scaffold
   * Lessons/Videos/Beats -> Script -> recording -> article). `title` defaults
   * empty, `priority` defaults 2 (the column default), matching Lesson's
   * triage convention (lower sorts first). `beforeLearningGoalId` anchors the
   * new row immediately before that one; `null`/absent appends to the end
   * (see {@link computeOrder}). `options.id` names the new row, for a
   * caller (the Planning Diagram) that has already shown it under that id.
   */
  const createLearningGoal = Effect.fn("createLearningGoal")(function* (
    sectionId: string,
    fields: LearningGoalFields = {},
    beforeLearningGoalId: string | null = null,
    options: { id?: string } = {}
  ) {
    yield* requireDraftForSection(db, sectionId);
    const section = yield* makeDbCall(() =>
      db.query.sections.findFirst({
        where: eq(sections.id, sectionId),
        columns: { id: true, repoVersionId: true },
      })
    );
    if (!section) {
      return yield* new NotFoundError({
        type: "section",
        params: { id: sectionId },
      });
    }

    const existing = yield* listLearningGoalsBySectionId(sectionId);
    const order = computeOrder(existing, beforeLearningGoalId);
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
          repoVersionId: section.repoVersionId,
          sectionId,
          order,
          ...pruneLearningGoalFields(fields),
        })
        .returning()
    );

    if (!created) {
      return yield* new UnknownDBServiceError({
        cause: "No learning goal was returned from the database",
      });
    }

    // A brand-new Learning Goal has no Beats serving it yet — skip the round trip.
    return { ...created, beatIds: [] as string[] };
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
   * Reorder a Learning Goal within its Section. `beforeLearningGoalId ===
   * null` moves it to the end (see {@link computeOrder}, shared with
   * {@link createLearningGoal}). A move to another Section is
   * {@link moveLearningGoalToSection}.
   */
  const moveLearningGoal = Effect.fn("moveLearningGoal")(function* (
    id: string,
    beforeLearningGoalId: string | null
  ) {
    yield* requireDraftForLearningGoal(db, id);
    const current = yield* requireLearningGoal(id);

    const siblings = yield* listLearningGoalsBySectionId(
      yield* sectionIdOf(current)
    );
    const remaining = siblings.filter((g) => g.id !== id);
    const order = computeOrder(remaining, beforeLearningGoalId);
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

  const moveLearningGoalToSection = Effect.fn("moveLearningGoalToSection")(
    function* (id: string, sectionId: string) {
      yield* requireDraftForLearningGoal(db, id);
      const current = yield* requireLearningGoal(id);
      if (current.sectionId === sectionId) return current;
      const [from, to] = yield* Effect.forEach(
        [yield* sectionIdOf(current), sectionId],
        (sid) =>
          makeDbCall(() =>
            db.query.sections.findFirst({
              where: eq(sections.id, sid),
              columns: { repoVersionId: true },
            })
          )
      );
      if (!to || to.repoVersionId !== from?.repoVersionId) {
        return yield* new NotFoundError({
          type: "section",
          params: { id: sectionId },
        });
      }
      const siblings = yield* listLearningGoalsBySectionId(sectionId);
      const order = (siblings.at(-1)?.order ?? 0) + 1;
      yield* makeDbCall(() =>
        db
          .update(learningGoals)
          .set({ sectionId, order })
          .where(eq(learningGoals.id, id))
      );
      return yield* requireLearningGoal(id);
    }
  );

  const restoreLearningGoal = Effect.fn("restoreLearningGoal")(function* (
    goal: RestoredLearningGoal
  ) {
    const row = yield* makeDbCall(() =>
      db.query.learningGoals.findFirst({
        where: eq(learningGoals.id, goal.id),
        columns: { archived: true, sectionId: true },
      })
    );
    if (!row) {
      const created = yield* createLearningGoal(
        goal.sectionId,
        { title: goal.title, priority: goal.priority },
        null,
        { id: goal.id }
      );
      const refusedLoops: string[][] = [];
      return { ...created, refusedLoops };
    }
    yield* requireDraftForLearningGoal(db, goal.id);
    if (row.archived) {
      const siblings = yield* listLearningGoalsBySectionId(
        row.sectionId ?? goal.sectionId
      );
      const order = (siblings.at(-1)?.order ?? 0) + 1;
      yield* makeDbCall(() =>
        db
          .update(learningGoals)
          .set({ archived: false, order })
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
    listLearningGoalsBySectionId,
    getLearningGoalById: requireLearningGoal,
    createLearningGoal,
    updateLearningGoal,
    moveLearningGoal,
    moveLearningGoalToSection,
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
        "restoreLearningGoal",
      ]);
    }),
  }
) {}
