import { DrizzleService, type Database } from "./drizzle-service.server.js";
import { learningGoals, lessons, sections, videos } from "../db/schema.js";
import {
  NotFoundError,
  UnknownDBServiceError,
  SectionPathTakenError,
  LessonPathTakenError,
  LessonHasVideosError,
} from "./db-service-errors.js";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { AuthoringStatus } from "./lesson-authoring-status.js";
import { parseLessonPath } from "./lesson-path-service.js";
import { parseSectionPath } from "./section-path-service.js";
import {
  requireDraft,
  requireDraftForLesson,
  requireDraftForLessons,
  requireDraftForSection,
  requireDraftForSections,
} from "./draft-guard.server.js";
import { transactionalizeWrites } from "./with-db-transaction.server.js";
import { bumpRev, type ExpectedRev } from "./stale-write-guard.server.js";
import { now } from "../features/time/clock.js";
import { movedByReorder, recordEdit, recordEdits } from "./edit-log.server.js";
import { goalPriorities, withLessonPriority } from "./lesson-priority-read.js";

const makeDbCall = <T>(fn: () => Promise<T>) => {
  return Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });
};

/**
 * Recovers a title from a freshly-created section/lesson directory name so the
 * title-driven path projection can reproduce that folder on read. A numbered
 * path ("01-intro" / "01.03-hooks") yields its slug segment ("intro" /
 * "hooks"); a raw name ("My Section") is kept verbatim.
 * Mirrors the section-title backfill for rows created after that ran.
 */
const titleFromSectionPathWithNumber = (pathWithNumber: string): string =>
  parseSectionPath(pathWithNumber)?.slug ?? pathWithNumber;

const titleFromLessonPathWithNumber = (pathWithNumber: string): string =>
  parseLessonPath(pathWithNumber)?.slug ?? pathWithNumber;

const createLessonSectionOperationsUnwrapped = (db: Database) => {
  const getLessonById = Effect.fn("getLessonById")(function* (id: string) {
    const lesson = yield* makeDbCall(() =>
      db.query.lessons.findFirst({
        where: eq(lessons.id, id),
        with: {
          learningGoals: goalPriorities,
          videos: {
            orderBy: asc(videos.title),
          },
        },
      })
    );

    if (!lesson) {
      return yield* new NotFoundError({
        type: "getLessonById",
        params: { id },
      });
    }

    return withLessonPriority(lesson);
  });

  const getLessonsBySectionId = Effect.fn("getLessonsBySectionId")(function* (
    sectionId: string
  ) {
    const rows = yield* makeDbCall(() =>
      db.query.lessons.findMany({
        where: and(
          eq(lessons.sectionId, sectionId),
          eq(lessons.archived, false)
        ),
        orderBy: asc(lessons.order),
        with: { learningGoals: goalPriorities },
      })
    );
    return rows.map(withLessonPriority);
  });

  const getLessonWithHierarchyById = Effect.fn("getLessonWithHierarchyById")(
    function* (id: string) {
      const lesson = yield* makeDbCall(() =>
        db.query.lessons.findFirst({
          where: eq(lessons.id, id),
          with: {
            learningGoals: goalPriorities,
            section: {
              with: {
                commit: {
                  with: {
                    repo: true,
                  },
                },
              },
            },
          },
        })
      );

      if (!lesson) {
        return yield* new NotFoundError({
          type: "getLessonWithHierarchyById",
          params: { id },
        });
      }

      return withLessonPriority(lesson);
    }
  );

  const getSectionWithHierarchyById = Effect.fn("getSectionWithHierarchyById")(
    function* (id: string) {
      const section = yield* makeDbCall(() =>
        db.query.sections.findFirst({
          where: eq(sections.id, id),
          with: {
            commit: {
              with: {
                repo: true,
              },
            },
          },
        })
      );

      if (!section) {
        return yield* new NotFoundError({
          type: "getSectionWithHierarchyById",
          params: { id },
        });
      }

      return section;
    }
  );

  const createSections = Effect.fn("createSections")(function* ({
    sections: newSections,
    commitId,
  }: {
    sections: {
      sectionPathWithNumber: string;
      sectionNumber: number;
    }[];
    commitId: string;
  }) {
    yield* requireDraft(db, commitId);
    const seen = new Set<string>();
    for (const section of newSections) {
      if (seen.has(section.sectionPathWithNumber)) {
        return yield* new SectionPathTakenError({
          path: section.sectionPathWithNumber,
          message: `Section name "${section.sectionPathWithNumber}" is already taken in this version`,
        });
      }
      seen.add(section.sectionPathWithNumber);
    }

    const sectionResult = yield* makeDbCall(() =>
      db
        .insert(sections)
        .values(
          newSections.map((section) => ({
            commitId,
            title: titleFromSectionPathWithNumber(
              section.sectionPathWithNumber
            ),
            order: section.sectionNumber,
          }))
        )
        .returning()
    );
    yield* recordEdits(
      db,
      "section",
      sectionResult.map((row) => row.id),
      "create"
    );

    return sectionResult;
  });

  const createLessons = Effect.fn("createLessons")(function* (
    sectionId: string,
    newLessons: {
      lessonPathWithNumber: string;
      lessonNumber: number;
    }[]
  ) {
    yield* requireDraftForSection(db, sectionId);
    const seen = new Set<string>();
    for (const lesson of newLessons) {
      if (seen.has(lesson.lessonPathWithNumber)) {
        return yield* new LessonPathTakenError({
          path: lesson.lessonPathWithNumber,
          message: `Lesson name "${lesson.lessonPathWithNumber}" is already taken in this section`,
        });
      }
      seen.add(lesson.lessonPathWithNumber);
    }

    const lessonResult = yield* makeDbCall(() =>
      db
        .insert(lessons)
        .values(
          newLessons.map((lesson) => ({
            sectionId,
            // Seed title from the folder name so the derived path reproduces it.
            title: titleFromLessonPathWithNumber(lesson.lessonPathWithNumber),
            order: lesson.lessonNumber,
            authoringStatus: "todo" satisfies AuthoringStatus,
          }))
        )
        .returning()
    );
    yield* recordEdits(
      db,
      "lesson",
      lessonResult.map((row) => row.id),
      "create"
    );

    return lessonResult;
  });

  const createLesson = Effect.fn("createLesson")(function* (
    sectionId: string,
    opts: {
      title: string;
      order: number;
    }
  ) {
    yield* requireDraftForSection(db, sectionId);
    const lessonResult = yield* makeDbCall(() =>
      db
        .insert(lessons)
        .values({
          sectionId,
          title: opts.title,
          order: opts.order,
          authoringStatus: "todo",
        })
        .returning()
    );
    yield* recordEdits(
      db,
      "lesson",
      lessonResult.map((row) => row.id),
      "create"
    );

    return lessonResult;
  });

  const updateLesson = Effect.fn("updateLesson")(function* (
    lessonId: string,
    lesson: {
      title?: string;
      description?: string;
      icon?: string | null;
      priority?: number;
      authoringStatus?: string | null;
      optional?: boolean;
    },
    expectedRev: ExpectedRev
  ) {
    yield* requireDraftForLesson(db, lessonId);
    const rev = yield* bumpRev(db, "lesson", lessonId, expectedRev);
    yield* makeDbCall(() =>
      db
        .update(lessons)
        .set({
          title: lesson.title,
          description: lesson.description,
          icon: lesson.icon,
          priority: lesson.priority,
          authoringStatus: lesson.authoringStatus,
          optional: lesson.optional,
        })
        .where(eq(lessons.id, lessonId))
    );
    yield* recordEdit(db, { kind: "lesson", id: lessonId, action: "update" });

    return { rev };
  });

  const setLessonPlacement = Effect.fn("setLessonPlacement")(function* (
    lessonId: string,
    placement: { sectionId: string; order: number }
  ) {
    yield* requireDraftForLesson(db, lessonId);
    yield* makeDbCall(() =>
      db
        .update(lessons)
        .set({ sectionId: placement.sectionId, order: placement.order })
        .where(eq(lessons.id, lessonId))
    );
    yield* recordEdit(db, { kind: "lesson", id: lessonId, action: "move" });
  });

  const deleteLesson = Effect.fn("deleteLesson")(function* (
    lessonId: string,
    options: { refuseIfHasVideos?: boolean } = {}
  ) {
    yield* requireDraftForLesson(db, lessonId);
    if (options.refuseIfHasVideos) {
      const lesson = yield* makeDbCall(() =>
        db.query.lessons.findFirst({
          where: eq(lessons.id, lessonId),
          columns: { title: true },
          with: {
            videos: {
              columns: { id: true },
              where: eq(videos.archived, false),
            },
          },
        })
      );
      if (lesson && lesson.videos.length > 0) {
        return yield* new LessonHasVideosError({
          lessonId,
          title: lesson.title,
        });
      }
    }
    const lessonResult = yield* makeDbCall(() =>
      db.update(lessons).set({ archived: true }).where(eq(lessons.id, lessonId))
    );
    yield* makeDbCall(() =>
      db
        .update(learningGoals)
        .set({ lessonId: null })
        .where(eq(learningGoals.lessonId, lessonId))
    );
    yield* recordEdit(db, { kind: "lesson", id: lessonId, action: "archive" });

    return lessonResult;
  });

  /**
   * Archived Lessons of one Section, in Section order — the list the
   * Unarchive action is offered from. Archived Lessons are hidden everywhere
   * else.
   */
  const getArchivedLessonsBySectionId = Effect.fn(
    "getArchivedLessonsBySectionId"
  )(function* (sectionId: string) {
    return yield* makeDbCall(() =>
      db.query.lessons.findMany({
        where: and(
          eq(lessons.sectionId, sectionId),
          eq(lessons.archived, true)
        ),
        orderBy: asc(lessons.order),
      })
    );
  });

  /**
   * The undo of deleteLesson: the Lesson goes back into its Section with its
   * Videos, as it was. Archive leaves `order` untouched, so the Lesson returns
   * to its original slot when no live sibling has taken that order since,
   * and to the end of the Section otherwise. Draft-guarded like archive: only
   * the Draft's row changes, and the Draft is marked Has Changes.
   * Refused when its Section is archived (there is nowhere to go back to) or
   * a live sibling has taken its title (LessonPathTakenError).
   */
  const unarchiveLesson = Effect.fn("unarchiveLesson")(function* (
    lessonId: string
  ) {
    yield* requireDraftForLesson(db, lessonId);
    const lesson = yield* makeDbCall(() =>
      db.query.lessons.findFirst({
        where: eq(lessons.id, lessonId),
        with: { section: { columns: { archivedAt: true } } },
      })
    );
    if (!lesson || lesson.section.archivedAt) {
      return yield* new NotFoundError({
        type: "unarchiveLesson",
        params: { lessonId },
      });
    }
    const { section: _section, ...row } = lesson;
    if (!lesson.archived) return row;

    const siblings = yield* makeDbCall(() =>
      db.query.lessons.findMany({
        where: and(
          eq(lessons.sectionId, lesson.sectionId),
          eq(lessons.archived, false)
        ),
        columns: { order: true, title: true },
      })
    );
    if (lesson.title && siblings.some((s) => s.title === lesson.title)) {
      return yield* new LessonPathTakenError({
        path: lesson.title,
        message: `Lesson name "${lesson.title}" is already taken in its section; rename one first`,
      });
    }
    const order = siblings.some((s) => s.order === lesson.order)
      ? Math.max(...siblings.map((s) => s.order)) + 1
      : lesson.order;

    const [restored] = yield* makeDbCall(() =>
      db
        .update(lessons)
        .set({ archived: false, order })
        .where(eq(lessons.id, lessonId))
        .returning()
    );
    yield* recordEdit(db, { kind: "lesson", id: lessonId, action: "restore" });
    return restored!;
  });

  const deleteSection = Effect.fn("deleteSection")(function* (
    sectionId: string
  ) {
    yield* requireDraftForSection(db, sectionId);
    yield* recordEdit(db, { kind: "section", id: sectionId, action: "delete" });
    const sectionResult = yield* makeDbCall(() =>
      db.delete(sections).where(eq(sections.id, sectionId))
    );

    return sectionResult;
  });

  const archiveSection = Effect.fn("archiveSection")(function* (
    sectionId: string
  ) {
    yield* requireDraftForSection(db, sectionId);
    yield* makeDbCall(() =>
      db
        .update(learningGoals)
        .set({ lessonId: null })
        .where(
          inArray(
            learningGoals.lessonId,
            db
              .select({ id: lessons.id })
              .from(lessons)
              .where(eq(lessons.sectionId, sectionId))
          )
        )
    );
    const archived = yield* makeDbCall(() =>
      db
        .update(sections)
        .set({ archivedAt: now() })
        .where(eq(sections.id, sectionId))
    );
    yield* recordEdit(db, {
      kind: "section",
      id: sectionId,
      action: "archive",
    });
    return archived;
  });

  const updateSectionOrder = Effect.fn("updateSectionOrder")(function* (
    sectionId: string,
    order: number
  ) {
    yield* requireDraftForSection(db, sectionId);
    const moved = yield* makeDbCall(() =>
      db.update(sections).set({ order }).where(eq(sections.id, sectionId))
    );
    yield* recordEdit(db, { kind: "section", id: sectionId, action: "move" });
    return moved;
  });

  const updateSectionTitle = Effect.fn("updateSectionTitle")(function* (
    sectionId: string,
    title: string,
    expectedRev: ExpectedRev
  ) {
    yield* requireDraftForSection(db, sectionId);
    const rev = yield* bumpRev(db, "section", sectionId, expectedRev);
    yield* makeDbCall(() =>
      db.update(sections).set({ title }).where(eq(sections.id, sectionId))
    );
    yield* recordEdit(db, { kind: "section", id: sectionId, action: "update" });
    return { rev };
  });

  const updateSectionDescription = Effect.fn("updateSectionDescription")(
    function* (
      sectionId: string,
      description: string,
      expectedRev: ExpectedRev
    ) {
      yield* requireDraftForSection(db, sectionId);
      const rev = yield* bumpRev(db, "section", sectionId, expectedRev);
      yield* makeDbCall(() =>
        db
          .update(sections)
          .set({ description })
          .where(eq(sections.id, sectionId))
      );
      yield* recordEdit(db, {
        kind: "section",
        id: sectionId,
        action: "update",
      });
      return { rev };
    }
  );

  const getSectionsByIds = Effect.fn("getSectionsByIds")(function* (
    ids: readonly string[]
  ) {
    if (ids.length === 0) return [];
    return yield* makeDbCall(() =>
      db.query.sections.findMany({
        where: inArray(sections.id, ids as string[]),
        with: { lessons: { where: eq(lessons.archived, false) } },
      })
    );
  });

  const getSectionsByDraftOrCommitId = Effect.fn(
    "getSectionsByDraftOrCommitId"
  )(function* (draftOrCommitId: string) {
    return yield* makeDbCall(() =>
      db.query.sections.findMany({
        where: and(
          eq(sections.commitId, draftOrCommitId),
          isNull(sections.archivedAt)
        ),
        orderBy: asc(sections.order),
      })
    );
  });

  /**
   * Like getSectionsByDraftOrCommitId, but each section carries its lessons.
   * Used to determine whether a
   * section contains at least one lesson — never from its path prefix.
   */
  const getSectionsWithLessonsByDraftOrCommitId = Effect.fn(
    "getSectionsWithLessonsByDraftOrCommitId"
  )(function* (draftOrCommitId: string) {
    return yield* makeDbCall(() =>
      db.query.sections.findMany({
        where: and(
          eq(sections.commitId, draftOrCommitId),
          isNull(sections.archivedAt)
        ),
        orderBy: asc(sections.order),
        with: { lessons: { where: eq(lessons.archived, false) } },
      })
    );
  });

  const updateLessonOrder = Effect.fn("updateLessonOrder")(function* (
    lessonId: string,
    order: number
  ) {
    yield* requireDraftForLesson(db, lessonId);
    const moved = yield* makeDbCall(() =>
      db.update(lessons).set({ order }).where(eq(lessons.id, lessonId))
    );
    yield* recordEdit(db, { kind: "lesson", id: lessonId, action: "move" });
    return moved;
  });

  /**
   * Updates the order of multiple lessons in a single SQL query using a
   * CASE WHEN expression. Much faster than N sequential updateLessonOrder
   * calls — critical when reordering many lessons, where DB round trips
   * are the only work being done.
   */
  const batchUpdateLessonOrders = Effect.fn("batchUpdateLessonOrders")(
    function* (
      updates: { id: string; order: number }[],
      moved?: readonly string[]
    ) {
      if (updates.length === 0) return;
      const ids = updates.map((u) => u.id);
      // Guard every distinct owning version — a mixed-version batch must not
      // slip past a first-element check.
      yield* requireDraftForLessons(db, ids);
      const before = yield* makeDbCall(() =>
        db
          .select({ id: lessons.id, order: lessons.order })
          .from(lessons)
          .where(inArray(lessons.id, ids))
      );

      yield* makeDbCall(() =>
        db
          .update(lessons)
          .set({ order: sql`-1 * ${lessons.order} - 1` })
          .where(inArray(lessons.id, ids))
      );

      const orderExpr = sql`case ${sql.join(
        updates.map(
          ({ id, order }) =>
            sql`when ${lessons.id} = ${id} then ${order}::float8`
        ),
        sql` `
      )} end`;
      const reordered = yield* makeDbCall(() =>
        db
          .update(lessons)
          .set({ order: orderExpr })
          .where(inArray(lessons.id, ids))
      );
      yield* recordEdits(
        db,
        "lesson",
        moved ??
          movedByReorder(
            new Map(before.map((row) => [row.id, row.order])),
            updates
          ),
        "move"
      );
      return reordered;
    }
  );

  /**
   * Updates the order of multiple sections in a single SQL query using a
   * CASE WHEN expression. Equivalent to batchUpdateLessonOrders but for
   * sections.
   *
   * Two-phase update: the unique index on (commitId, order) is checked
   * per-row in PGlite, so shifting orders through each other in one statement
   * would violate the constraint. Moving all affected rows to negative
   * temporaries first avoids the collision.
   */
  const batchUpdateSectionOrders = Effect.fn("batchUpdateSectionOrders")(
    function* (
      updates: { id: string; order: number }[],
      moved?: readonly string[]
    ) {
      if (updates.length === 0) return;
      const ids = updates.map((u) => u.id);
      // Guard every distinct owning version — a mixed-version batch must not
      // slip past a first-element check.
      yield* requireDraftForSections(db, ids);
      const before = yield* makeDbCall(() =>
        db
          .select({ id: sections.id, order: sections.order })
          .from(sections)
          .where(inArray(sections.id, ids))
      );

      yield* makeDbCall(() =>
        db
          .update(sections)
          .set({ order: sql`-1 * ${sections.order} - 1` })
          .where(inArray(sections.id, ids))
      );

      const orderExpr = sql`case ${sql.join(
        updates.map(
          ({ id, order }) =>
            sql`when ${sections.id} = ${id} then ${order}::float8`
        ),
        sql` `
      )} end`;
      const reordered = yield* makeDbCall(() =>
        db
          .update(sections)
          .set({ order: orderExpr })
          .where(inArray(sections.id, ids))
      );
      yield* recordEdits(
        db,
        "section",
        moved ??
          movedByReorder(
            new Map(before.map((row) => [row.id, row.order])),
            updates
          ),
        "move"
      );
      return reordered;
    }
  );

  return {
    getLessonById,
    getLessonsBySectionId,
    getLessonWithHierarchyById,
    getSectionWithHierarchyById,
    createSections,
    createLessons,
    createLesson,
    updateLesson,
    setLessonPlacement,
    deleteLesson,
    getArchivedLessonsBySectionId,
    unarchiveLesson,
    deleteSection,
    archiveSection,
    updateSectionOrder,
    updateSectionTitle,
    updateSectionDescription,
    getSectionsByIds,
    getSectionsByDraftOrCommitId,
    getSectionsWithLessonsByDraftOrCommitId,
    updateLessonOrder,
    batchUpdateLessonOrders,
    batchUpdateSectionOrders,
  };
};

/** Each write runs in one txn with its draft-guard's version-row lock (#1403). */
const createLessonSectionOperations = (db: Database) =>
  transactionalizeWrites(db, createLessonSectionOperationsUnwrapped, [
    "createSections",
    "createLessons",
    "createLesson",
    "updateLesson",
    "setLessonPlacement",
    "deleteLesson",
    "unarchiveLesson",
    "deleteSection",
    "archiveSection",
    "updateSectionOrder",
    "updateSectionTitle",
    "updateSectionDescription",
    "updateLessonOrder",
    "batchUpdateLessonOrders",
    "batchUpdateSectionOrders",
  ]);

export class LessonSectionOperationsService extends Effect.Service<LessonSectionOperationsService>()(
  "LessonSectionOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return createLessonSectionOperations(db);
    }),
  }
) {}
