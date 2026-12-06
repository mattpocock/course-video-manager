import { DrizzleService, type Database } from "./drizzle-service.server.js";
import {
  beatLearningGoals,
  beats,
  lessons,
  sections,
  videos,
} from "../db/schema.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import {
  DEFAULT_BEAT_KIND,
  type BeatKind,
} from "../features/beats/beat-kinds.js";
import { and, asc, eq, isNull } from "drizzle-orm";
import { generateNKeysBetween } from "fractional-indexing";
import { Effect } from "effect";
import { bumpRev, type ExpectedRev } from "./stale-write-guard.server.js";
import { transactionalizeWrites } from "./with-db-transaction.server.js";
import {
  requireDraftForBeat,
  requireDraftForVideo,
} from "./draft-guard.server.js";

const makeDbCall = <T>(fn: () => Promise<T>) => {
  return Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });
};

/**
 * Flatten a beat row's `beatLearningGoals` join rows into a plain
 * `learningGoalIds` array — every read below returns this shape rather than
 * the raw join table, so callers never see the join table itself. Joins whose
 * Learning Goal is archived are dropped defensively (mirrors `withBeatIds` in
 * db-learning-goal-operations.server.ts) — a deleted Learning Goal is never
 * hard-deleted either, only flagged, so a stale join row shouldn't surface it.
 */
const withLearningGoalIds = <
  T extends {
    beatLearningGoals: {
      learningGoalId: string;
      learningGoal: { archived: boolean } | null;
    }[];
  },
>(
  row: T
) => {
  const { beatLearningGoals: joins, ...rest } = row;
  return {
    ...rest,
    learningGoalIds: joins
      .filter((j) => j.learningGoal?.archived === false)
      .map((j) => j.learningGoalId),
  };
};

export type BeatListScope =
  { readonly lessonId: string } | { readonly sectionId: string };

const beatLearningGoalsQuery = {
  columns: { learningGoalId: true },
  with: { learningGoal: { columns: { archived: true } } },
} as const;

export const createBeatOperations = (db: Database) => {
  /** Non-archived beats of a video, sorted by their fractional `order` key. */
  const listBeatsByVideoId = (videoId: string) =>
    makeDbCall(() =>
      db.query.beats.findMany({
        where: and(eq(beats.videoId, videoId), eq(beats.archived, false)),
        orderBy: asc(beats.order),
        with: {
          beatLearningGoals: beatLearningGoalsQuery,
        },
      })
    ).pipe(Effect.map((rows) => rows.map(withLearningGoalIds)));

  const listBeatsByScope = Effect.fn("listBeatsByScope")(function* (
    scope: BeatListScope
  ) {
    const beatQuery = {
      where: eq(beats.archived, false),
      orderBy: asc(beats.order),
      with: {
        beatLearningGoals: beatLearningGoalsQuery,
      },
    } as const;

    if ("sectionId" in scope) {
      const section = yield* makeDbCall(() =>
        db.query.sections.findFirst({
          where: and(
            eq(sections.id, scope.sectionId),
            isNull(sections.archivedAt)
          ),
          with: {
            lessons: {
              where: eq(lessons.archived, false),
              orderBy: asc(lessons.order),
              with: {
                videos: {
                  where: eq(videos.archived, false),
                  orderBy: asc(videos.title),
                  with: { beats: beatQuery },
                },
              },
            },
          },
        })
      );
      if (!section) {
        return yield* new NotFoundError({
          type: "section",
          params: { id: scope.sectionId },
        });
      }
      return section.lessons.flatMap((lesson) =>
        lesson.videos.flatMap((video) => video.beats.map(withLearningGoalIds))
      );
    }

    const lesson = yield* makeDbCall(() =>
      db.query.lessons.findFirst({
        where: and(eq(lessons.id, scope.lessonId), eq(lessons.archived, false)),
        with: {
          section: { columns: { archivedAt: true } },
          videos: {
            where: eq(videos.archived, false),
            orderBy: asc(videos.title),
            with: { beats: beatQuery },
          },
        },
      })
    );
    if (!lesson || lesson.section.archivedAt !== null) {
      return yield* new NotFoundError({
        type: "lesson",
        params: { id: scope.lessonId },
      });
    }
    return lesson.videos.flatMap((video) =>
      video.beats.map(withLearningGoalIds)
    );
  });

  /**
   * Create a Beat in the Video's plan, with the given `title` (default
   * empty), `kind` (defaulting to Definition) and free-text `description`
   * (default empty). `beforeBeatId` anchors the new Beat immediately
   * before that one; `null`/absent appends to the end. Mirrors the
   * fractional-key positioning of {@link moveBeat}.
   */
  const createBeat = Effect.fn("createBeat")(function* (
    videoId: string,
    kind: BeatKind = DEFAULT_BEAT_KIND,
    beforeBeatId: string | null = null,
    title: string = "",
    description: string = ""
  ) {
    yield* requireDraftForVideo(db, videoId);
    const existing = yield* listBeatsByVideoId(videoId);

    let prevOrder: string | null;
    let nextOrder: string | null;
    if (beforeBeatId === null) {
      prevOrder = existing.at(-1)?.order ?? null;
      nextOrder = null;
    } else {
      const idx = existing.findIndex((s) => s.id === beforeBeatId);
      if (idx === -1) {
        return yield* new NotFoundError({
          type: "beat",
          params: { id: beforeBeatId },
        });
      }
      prevOrder = existing[idx - 1]?.order ?? null;
      nextOrder = existing[idx]!.order;
    }

    const [order] = generateNKeysBetween(prevOrder, nextOrder, 1);

    const [beat] = yield* makeDbCall(() =>
      db
        .insert(beats)
        .values({
          videoId,
          kind,
          title,
          description,
          order: order!,
        })
        .returning()
    );

    if (!beat) {
      return yield* new UnknownDBServiceError({
        cause: "No beat was returned from the database",
      });
    }

    // A brand-new Beat has no Learning Goal links yet — skip the round trip.
    return { ...beat, learningGoalIds: [] as string[] };
  });

  const requireBeat = (id: string) =>
    Effect.gen(function* () {
      const updated = yield* makeDbCall(() =>
        db.query.beats.findFirst({
          where: eq(beats.id, id),
          with: {
            beatLearningGoals: {
              columns: { learningGoalId: true },
              with: { learningGoal: { columns: { archived: true } } },
            },
          },
        })
      );
      if (!updated) {
        return yield* new NotFoundError({ type: "beat", params: { id } });
      }
      return withLearningGoalIds(updated);
    });

  const updateBeat = Effect.fn("updateBeat")(function* (
    id: string,
    fields: {
      readonly title?: string;
      readonly description?: string;
      readonly kind?: BeatKind;
      readonly learningGoalIds?: readonly string[];
    },
    expectedRev: ExpectedRev
  ) {
    yield* requireDraftForBeat(db, id);
    const rev = yield* bumpRev(db, "beat", id, expectedRev);
    if (rev === null) {
      return yield* new NotFoundError({ type: "beat", params: { id } });
    }
    const { learningGoalIds, ...columns } = fields;
    if (Object.values(columns).some((value) => value !== undefined)) {
      yield* makeDbCall(() =>
        db.update(beats).set(columns).where(eq(beats.id, id))
      );
    }
    if (learningGoalIds !== undefined) {
      const uniqueIds = [...new Set(learningGoalIds)];
      yield* makeDbCall(() =>
        db.delete(beatLearningGoals).where(eq(beatLearningGoals.beatId, id))
      );
      if (uniqueIds.length > 0) {
        yield* makeDbCall(() =>
          db.insert(beatLearningGoals).values(
            uniqueIds.map((learningGoalId) => ({
              beatId: id,
              learningGoalId,
            }))
          )
        );
      }
    }
    return yield* requireBeat(id);
  });

  const renameBeat = (id: string, title: string, expectedRev: ExpectedRev) =>
    updateBeat(id, { title }, expectedRev);

  /**
   * Set a Beat's free-text planning Beat Description (default `""`). Purely
   * an in-app authoring aid — never published. The description rides on the
   * beat row, so moving a Beat between Videos preserves it automatically.
   */
  const setBeatDescription = (
    id: string,
    description: string,
    expectedRev: ExpectedRev
  ) => updateBeat(id, { description }, expectedRev);

  const setBeatKind = (id: string, kind: BeatKind, expectedRev: ExpectedRev) =>
    updateBeat(id, { kind }, expectedRev);

  /**
   * Replace the full set of Learning Goals a Beat serves. There is no
   * incremental add/remove verb, only "set". An empty array clears every
   * link; it is the caller's job (the CLI / editor mutation) to decide whether
   * that is allowed, since the "every Beat needs >=1 Learning Goal" rule is a
   * Section-scoped warning, not a DB constraint.
   */
  const setBeatLearningGoals = (
    id: string,
    learningGoalIds: readonly string[],
    expectedRev: ExpectedRev
  ) => updateBeat(id, { learningGoalIds }, expectedRev);

  /**
   * Archive a Beat. Also removes its `beatLearningGoals` join rows (same
   * delete used by {@link setBeatLearningGoals}) so a deleted Beat's id
   * cannot linger inside a Learning Goal's `beatIds` forever — a Beat is
   * never hard-deleted, only flagged, so without this the join row would
   * survive it indefinitely. `withBeatIds` in
   * db-learning-goal-operations.server.ts also filters archived Beats out of
   * `beatIds` directly, as defense in depth if a row like this is ever missed.
   */
  const deleteBeat = Effect.fn("deleteBeat")(function* (id: string) {
    yield* requireDraftForBeat(db, id);
    yield* makeDbCall(() =>
      db.update(beats).set({ archived: true }).where(eq(beats.id, id))
    );
    yield* makeDbCall(() =>
      db.delete(beatLearningGoals).where(eq(beatLearningGoals.beatId, id))
    );
    return { success: true as const };
  });

  /**
   * Move a Beat within its Video (reorder) or into another Video. Reassigns
   * `videoId` to the target and computes a fractional key strictly between the
   * drop neighbours. `beforeBeatId === null` appends to the target's end.
   * Mirrors the cross-section lesson move shape (ADR 0011/0013).
   */
  const moveBeat = Effect.fn("moveBeat")(function* (
    beatId: string,
    targetVideoId: string,
    beforeBeatId: string | null
  ) {
    yield* requireBeat(beatId);
    yield* requireDraftForBeat(db, beatId);
    yield* requireDraftForVideo(db, targetVideoId);

    // The target's beats as they'd look without the moved one.
    const targetBeats = yield* listBeatsByVideoId(targetVideoId);
    const remaining = targetBeats.filter((s) => s.id !== beatId);

    let prevOrder: string | null;
    let nextOrder: string | null;
    if (beforeBeatId === null) {
      prevOrder = remaining.at(-1)?.order ?? null;
      nextOrder = null;
    } else {
      const idx = remaining.findIndex((s) => s.id === beforeBeatId);
      if (idx === -1) {
        return yield* new NotFoundError({
          type: "beat",
          params: { id: beforeBeatId },
        });
      }
      prevOrder = remaining[idx - 1]?.order ?? null;
      nextOrder = remaining[idx]!.order;
    }

    const [order] = generateNKeysBetween(prevOrder, nextOrder, 1);

    yield* makeDbCall(() =>
      db
        .update(beats)
        .set({ videoId: targetVideoId, order: order! })
        .where(eq(beats.id, beatId))
    );

    return yield* requireBeat(beatId);
  });

  return {
    listBeatsByVideoId,
    listBeatsByScope,
    getBeatById: requireBeat,
    createBeat,
    updateBeat,
    renameBeat,
    setBeatDescription,
    setBeatKind,
    setBeatLearningGoals,
    deleteBeat,
    moveBeat,
  };
};

export class BeatOperationsService extends Effect.Service<BeatOperationsService>()(
  "BeatOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return transactionalizeWrites(db, createBeatOperations, [
        "createBeat",
        "deleteBeat",
        "moveBeat",
        "updateBeat",
        "renameBeat",
        "setBeatDescription",
        "setBeatKind",
        "setBeatLearningGoals",
      ]);
    }),
  }
) {}
