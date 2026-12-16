import type { Database } from "./drizzle-service.server.js";
import {
  chapterLearningGoals,
  chapters,
  clips,
  learningGoals,
} from "../db/schema.js";
import {
  ChapterLearningGoalCrossCourseError,
  LearningGoalArchivedError,
  NotFoundError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import { and, asc, eq, inArray } from "drizzle-orm";
import { Effect } from "effect";
import { requireDraftForChapter } from "./draft-guard.server.js";
import { asOneEdit, recordEdit } from "./edit-log.server.js";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });

export const createChapterLearningGoalOperationsUnwrapped = (db: Database) => {
  const listChapterLearningGoalIds = Effect.fn("listChapterLearningGoalIds")(
    function* (chapterIds: readonly string[]) {
      const byChapter: Record<string, string[]> = {};
      for (const id of chapterIds) byChapter[id] = [];
      if (chapterIds.length === 0) return byChapter;
      const rows = yield* makeDbCall(() =>
        db
          .select({
            chapterId: chapterLearningGoals.chapterId,
            learningGoalId: chapterLearningGoals.learningGoalId,
          })
          .from(chapterLearningGoals)
          .innerJoin(
            learningGoals,
            eq(learningGoals.id, chapterLearningGoals.learningGoalId)
          )
          .where(
            and(
              inArray(chapterLearningGoals.chapterId, [...chapterIds]),
              eq(learningGoals.archived, false)
            )
          )
          .orderBy(learningGoals.order, learningGoals.id)
      );
      for (const row of rows)
        byChapter[row.chapterId]?.push(row.learningGoalId);
      return byChapter;
    }
  );

  const learningGoalIdsOf = (chapterId: string) =>
    listChapterLearningGoalIds([chapterId]).pipe(
      Effect.map((byChapter) => byChapter[chapterId] ?? [])
    );

  const chapterDraftOrCommitId = (chapterId: string) =>
    Effect.gen(function* () {
      const chapter = yield* makeDbCall(() =>
        db.query.chapters.findFirst({
          where: eq(chapters.id, chapterId),
          columns: { id: true },
          with: {
            video: {
              columns: { id: true },
              with: {
                lesson: {
                  columns: { id: true },
                  with: { section: { columns: { commitId: true } } },
                },
              },
            },
          },
        })
      );
      if (!chapter) {
        return yield* new NotFoundError({
          type: "chapter",
          params: { id: chapterId },
        });
      }
      return chapter.video?.lesson?.section.commitId ?? null;
    });

  const requireServableGoal = (
    chapterId: string,
    versionId: string | null,
    learningGoalId: string
  ) =>
    Effect.gen(function* () {
      const goal = yield* makeDbCall(() =>
        db.query.learningGoals.findFirst({
          where: eq(learningGoals.id, learningGoalId),
          columns: { id: true, archived: true, commitId: true },
        })
      );
      if (!goal) {
        return yield* new NotFoundError({
          type: "learningGoal",
          params: { id: learningGoalId },
        });
      }
      if (goal.archived) {
        return yield* new LearningGoalArchivedError({ learningGoalId });
      }
      if (versionId === null || goal.commitId !== versionId) {
        return yield* new ChapterLearningGoalCrossCourseError({
          chapterId,
          learningGoalId,
        });
      }
    });

  const linkChapterLearningGoals = Effect.fn("linkChapterLearningGoals")(
    function* (chapterId: string, learningGoalIds: readonly string[]) {
      yield* requireDraftForChapter(db, chapterId);
      const versionId = yield* chapterDraftOrCommitId(chapterId);
      const unique = [...new Set(learningGoalIds)];
      for (const id of unique) {
        yield* requireServableGoal(chapterId, versionId, id);
      }
      if (unique.length > 0) {
        yield* makeDbCall(() =>
          db
            .insert(chapterLearningGoals)
            .values(
              unique.map((learningGoalId) => ({ chapterId, learningGoalId }))
            )
            .onConflictDoNothing()
        );
      }
      yield* recordEdit(db, {
        kind: "chapter",
        id: chapterId,
        action: "update",
      });
      return yield* learningGoalIdsOf(chapterId);
    }
  );

  const unlinkChapterLearningGoals = Effect.fn("unlinkChapterLearningGoals")(
    function* (chapterId: string, learningGoalIds: readonly string[]) {
      yield* requireDraftForChapter(db, chapterId);
      yield* chapterDraftOrCommitId(chapterId);
      if (learningGoalIds.length > 0) {
        yield* makeDbCall(() =>
          db
            .delete(chapterLearningGoals)
            .where(
              and(
                eq(chapterLearningGoals.chapterId, chapterId),
                inArray(chapterLearningGoals.learningGoalId, [
                  ...learningGoalIds,
                ])
              )
            )
        );
      }
      yield* recordEdit(db, {
        kind: "chapter",
        id: chapterId,
        action: "update",
      });
      return yield* learningGoalIdsOf(chapterId);
    }
  );

  const setChapterLearningGoals = Effect.fn("setChapterLearningGoals")(
    function* (chapterId: string, learningGoalIds: readonly string[]) {
      const current = yield* learningGoalIdsOf(chapterId);
      const wanted = new Set(learningGoalIds);
      return yield* asOneEdit(
        db,
        Effect.gen(function* () {
          yield* linkChapterLearningGoals(chapterId, [...wanted]);
          return yield* unlinkChapterLearningGoals(
            chapterId,
            current.filter((id) => !wanted.has(id))
          );
        }),
        () => [{ kind: "chapter", id: chapterId, action: "update" }]
      );
    }
  );

  const listVideoChapterPlans = Effect.fn("listVideoChapterPlans")(function* (
    videoIds: readonly string[]
  ) {
    const plans: Record<
      string,
      {
        filmed: boolean;
        chapters: { id: string; name: string; learningGoalIds: string[] }[];
      }
    > = Object.fromEntries(
      videoIds.map((id) => [id, { filmed: false, chapters: [] }])
    );
    if (videoIds.length === 0) return plans;
    const ids = [...videoIds];
    const filmedRows = yield* makeDbCall(() =>
      db
        .selectDistinct({ videoId: clips.videoId })
        .from(clips)
        .where(and(inArray(clips.videoId, ids), eq(clips.archived, false)))
    );
    for (const { videoId } of filmedRows) {
      const plan = plans[videoId];
      if (plan) plan.filmed = true;
    }
    const chapterRows = yield* makeDbCall(() =>
      db
        .select({
          id: chapters.id,
          name: chapters.name,
          videoId: chapters.videoId,
        })
        .from(chapters)
        .where(
          and(inArray(chapters.videoId, ids), eq(chapters.archived, false))
        )
        .orderBy(asc(chapters.order), asc(chapters.id))
    );
    const goalIds = yield* listChapterLearningGoalIds(
      chapterRows.map((c) => c.id)
    );
    for (const chapter of chapterRows) {
      plans[chapter.videoId]?.chapters.push({
        id: chapter.id,
        name: chapter.name,
        learningGoalIds: goalIds[chapter.id] ?? [],
      });
    }
    return plans;
  });

  return {
    listVideoChapterPlans,
    listChapterLearningGoalIds,
    linkChapterLearningGoals,
    unlinkChapterLearningGoals,
    setChapterLearningGoals,
  };
};
