import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { LearningGoalOperationsService } from "./db-learning-goal-operations.server.js";
import { LessonSectionOperationsService } from "./db-lesson-section-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  beatLearningGoals,
  beats,
  chapterLearningGoals,
  chapters,
  courses,
  courseVersions,
  learningGoals,
  lessons,
  sections,
  videos,
  type DraftOrCommitState,
} from "../db/schema.js";
import { eq } from "drizzle-orm";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";

let testDb: TestDb;
let testLayer: Layer.Layer<
  LearningGoalOperationsService | LessonSectionOperationsService
>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;

  testLayer = Layer.mergeAll(
    LearningGoalOperationsService.Default,
    LessonSectionOperationsService.Default
  ).pipe(Layer.provide(Layer.succeed(DrizzleService, testDb as any)));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const makeDraft = async (commitState: DraftOrCommitState = "draft") => {
  const courseId = crypto.randomUUID();
  const versionId = crypto.randomUUID();
  await testDb
    .insert(courses)
    .values({ id: courseId, name: `course-${courseId}` });
  await testDb
    .insert(courseVersions)
    .values({ id: versionId, repoId: courseId, name: "v1", commitState });
  await testDb.insert(sections).values([
    { id: "section-1", repoVersionId: versionId, order: 1 },
    { id: "section-2", repoVersionId: versionId, order: 2 },
  ]);
  await testDb.insert(lessons).values([
    { id: "lesson-1", sectionId: "section-1", order: 1 },
    { id: "lesson-2", sectionId: "section-1", order: 2 },
    { id: "lesson-3", sectionId: "section-2", order: 1 },
  ]);
  return versionId;
};

const makeOtherDraft = async () => {
  const courseId = crypto.randomUUID();
  const versionId = crypto.randomUUID();
  await testDb.insert(courses).values({ id: courseId, name: "other-course" });
  await testDb.insert(courseVersions).values({
    id: versionId,
    repoId: courseId,
    name: "v1",
    commitState: "draft",
  });
  await testDb
    .insert(sections)
    .values({ id: "other-section", repoVersionId: versionId, order: 1 });
  await testDb
    .insert(lessons)
    .values({ id: "other-lesson", sectionId: "other-section", order: 1 });
  return versionId;
};

const publish = async (versionId: string) => {
  await testDb
    .update(courseVersions)
    .set({ commitState: "published" })
    .where(eq(courseVersions.id, versionId));
};

describe("createLearningGoal", () => {
  it.effect("defaults to an empty title/description and priority 2", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;

      const goal = yield* svc.createLearningGoal(draft);

      expect(goal.title).toBe("");
      expect(goal.description).toBe("");
      expect(goal.priority).toBe(2);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("without a Lesson, belongs to the Draft and to no Section", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;

      const goal = yield* svc.createLearningGoal(draft);

      expect(goal).toMatchObject({
        repoVersionId: draft,
        lessonId: null,
        sectionId: null,
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("in a Lesson, takes that Lesson's Section", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;

      const goal = yield* svc.createLearningGoal(draft, "lesson-3");

      expect(goal).toMatchObject({
        repoVersionId: draft,
        lessonId: "lesson-3",
        sectionId: "section-2",
      });
      const fetched = yield* svc.getLearningGoalById(goal.id);
      expect(fetched.sectionId).toBe("section-2");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses a Lesson from another Draft as not found", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      yield* Effect.promise(() => makeOtherDraft());
      const svc = yield* LearningGoalOperationsService;

      const error = yield* svc
        .createLearningGoal(draft, "other-lesson")
        .pipe(Effect.flip);

      expect(error._tag).toBe("NotFoundError");
      expect(yield* svc.listLearningGoalsByVersionId(draft)).toEqual([]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses an archived Lesson as not found", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      yield* Effect.promise(() =>
        testDb
          .update(lessons)
          .set({ archived: true })
          .where(eq(lessons.id, "lesson-1"))
      );
      const svc = yield* LearningGoalOperationsService;

      const error = yield* svc
        .createLearningGoal(draft, "lesson-1")
        .pipe(Effect.flip);

      expect(error._tag).toBe("NotFoundError");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("slots new goals after every goal in the Course", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;

      const first = yield* svc.createLearningGoal(draft, "lesson-3", {
        title: "first",
      });
      const second = yield* svc.createLearningGoal(draft, null, {
        title: "second",
      });
      const third = yield* svc.createLearningGoal(draft, "lesson-1", {
        title: "third",
      });

      expect(first.order).toBeLessThan(second.order);
      expect(second.order).toBeLessThan(third.order);

      const listed = yield* svc.listLearningGoalsByVersionId(draft);
      expect(listed.map((g) => g.id)).toEqual([first.id, second.id, third.id]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "inserts before the anchor goal when given beforeLearningGoalId",
    () =>
      Effect.gen(function* () {
        const draft = yield* Effect.promise(() => makeDraft());
        const svc = yield* LearningGoalOperationsService;

        const first = yield* svc.createLearningGoal(draft, "lesson-1");
        const third = yield* svc.createLearningGoal(draft, "lesson-1");
        const second = yield* svc.createLearningGoal(
          draft,
          "lesson-1",
          {},
          third.id
        );

        const listed = (yield* svc.listLearningGoalsByVersionId(draft)).filter(
          (g) => g.lessonId === "lesson-1"
        );
        expect(listed.map((g) => g.id)).toEqual([
          first.id,
          second.id,
          third.id,
        ]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses an anchor goal in another Lesson", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const elsewhere = yield* svc.createLearningGoal(draft, "lesson-2");

      const error = yield* svc
        .createLearningGoal(draft, "lesson-1", {}, elsewhere.id)
        .pipe(Effect.flip);

      expect(error._tag).toBe("NotFoundError");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("fails when beforeLearningGoalId does not exist", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;

      const result = yield* svc
        .createLearningGoal(draft, null, {}, "missing")
        .pipe(Effect.either);
      expect(result._tag).toBe("Left");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("fails NotFoundError when the Draft does not exist", () =>
    Effect.gen(function* () {
      const svc = yield* LearningGoalOperationsService;

      const result = yield* svc
        .createLearningGoal("missing-draft")
        .pipe(Effect.flip);
      expect(result._tag).toBe("NotFoundError");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("fails when the version is not a Draft", () =>
    Effect.gen(function* () {
      const commit = yield* Effect.promise(() => makeDraft("published"));
      const svc = yield* LearningGoalOperationsService;

      const result = yield* svc.createLearningGoal(commit).pipe(Effect.flip);
      expect(result._tag).toBe("VersionNotDraftError");
    }).pipe(Effect.provide(testLayer))
  );
});

describe("listLearningGoalsBySectionId", () => {
  it.effect(
    "lists a Section's Lessons' goals, Lesson by Lesson, and no Lesson-less goal",
    () =>
      Effect.gen(function* () {
        const draft = yield* Effect.promise(() => makeDraft());
        const svc = yield* LearningGoalOperationsService;
        const inSecondLesson = yield* svc.createLearningGoal(draft, "lesson-2");
        yield* svc.createLearningGoal(draft, null);
        yield* svc.createLearningGoal(draft, "lesson-3");
        const inFirstLesson = yield* svc.createLearningGoal(draft, "lesson-1");

        const listed = yield* svc.listLearningGoalsBySectionId("section-1");

        expect(listed.map((g) => g.id)).toEqual([
          inFirstLesson.id,
          inSecondLesson.id,
        ]);
        expect(listed.map((g) => g.sectionId)).toEqual([
          "section-1",
          "section-1",
        ]);
      }).pipe(Effect.provide(testLayer))
  );
});

describe("updateLearningGoal", () => {
  it.effect("patches only the provided fields", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const created = yield* svc.createLearningGoal(draft, null, {
        title: "Explain closures",
        description: "original",
        priority: 2,
      });

      const updated = yield* svc.updateLearningGoal(created.id, {
        priority: 1,
      });

      expect(updated.title).toBe("Explain closures");
      expect(updated.description).toBe("original");
      expect(updated.priority).toBe(1);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("fails once the owning version is no longer a Draft", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const created = yield* svc.createLearningGoal(draft);
      yield* Effect.promise(() => publish(draft));

      const result = yield* svc
        .updateLearningGoal(created.id, { title: "x" })
        .pipe(Effect.either);
      expect(result._tag).toBe("Left");
    }).pipe(Effect.provide(testLayer))
  );
});

describe("deleteLearningGoal", () => {
  it.effect("archives the goal instead of hard-deleting", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const created = yield* svc.createLearningGoal(draft);

      yield* svc.deleteLearningGoal(created.id);

      const remaining = yield* svc.listLearningGoalsByVersionId(draft);
      expect(remaining).toHaveLength(0);

      const row = yield* Effect.promise(() =>
        testDb.query.learningGoals.findFirst({
          where: eq(learningGoals.id, created.id),
        })
      );
      expect(row).toBeDefined();
      expect(row!.archived).toBe(true);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("fails once the owning version is no longer a Draft", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const created = yield* svc.createLearningGoal(draft);
      yield* Effect.promise(() => publish(draft));

      const result = yield* svc
        .deleteLearningGoal(created.id)
        .pipe(Effect.either);
      expect(result._tag).toBe("Left");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "removes its beatLearningGoals join rows (mirrors deleteBeat's own cascade)",
    () =>
      Effect.gen(function* () {
        const draft = yield* Effect.promise(() => makeDraft());
        const svc = yield* LearningGoalOperationsService;
        const created = yield* svc.createLearningGoal(draft);
        yield* Effect.promise(async () => {
          await testDb.insert(videos).values({
            id: "beat-1-video",
            title: "beat-1.mp4",
            originalFootagePath: "/footage/beat-1",
          });
          await testDb
            .insert(beats)
            .values({ id: "beat-1", videoId: "beat-1-video", order: "a0" });
          await testDb
            .insert(beatLearningGoals)
            .values({ beatId: "beat-1", learningGoalId: created.id });
        });

        yield* svc.deleteLearningGoal(created.id);

        const joins = yield* Effect.promise(() =>
          testDb.query.beatLearningGoals.findMany({
            where: eq(beatLearningGoals.learningGoalId, created.id),
          })
        );
        expect(joins).toHaveLength(0);
      }).pipe(Effect.provide(testLayer))
  );
});

describe("moveLearningGoal", () => {
  it.effect("reorders among the goals sharing its Lesson", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const a = yield* svc.createLearningGoal(draft);
      const b = yield* svc.createLearningGoal(draft);
      const c = yield* svc.createLearningGoal(draft);

      // Move c to sit before b -> order a, c, b.
      yield* svc.moveLearningGoal(c.id, b.id);

      const listed = yield* svc.listLearningGoalsByVersionId(draft);
      expect(listed.map((g) => g.id)).toEqual([a.id, c.id, b.id]);
      const moved = listed.find((g) => g.id === c.id)!;
      expect(a.order).toBeLessThan(moved.order);
      expect(moved.order).toBeLessThan(b.order);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses an anchor goal in another Lesson", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const inLesson = yield* svc.createLearningGoal(draft, "lesson-1");
      const lessonLess = yield* svc.createLearningGoal(draft);

      const error = yield* svc
        .moveLearningGoal(inLesson.id, lessonLess.id)
        .pipe(Effect.flip);

      expect(error._tag).toBe("NotFoundError");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("appends to the end when beforeLearningGoalId is null", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const a = yield* svc.createLearningGoal(draft);
      const b = yield* svc.createLearningGoal(draft);

      yield* svc.moveLearningGoal(a.id, null);

      const listed = yield* svc.listLearningGoalsByVersionId(draft);
      expect(listed.map((g) => g.id)).toEqual([b.id, a.id]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("fails once the owning version is no longer a Draft", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const a = yield* svc.createLearningGoal(draft);
      yield* svc.createLearningGoal(draft);
      yield* Effect.promise(() => publish(draft));

      const result = yield* svc
        .moveLearningGoal(a.id, null)
        .pipe(Effect.either);
      expect(result._tag).toBe("Left");
    }).pipe(Effect.provide(testLayer))
  );
});

describe("chapterIds", () => {
  /** A Chapter, in its own Video, serving the given Learning Goal. */
  const makeChapterServing = async (
    chapterId: string,
    learningGoalId: string
  ) => {
    await testDb.insert(videos).values({
      id: `${chapterId}-video`,
      title: `${chapterId}.mp4`,
      originalFootagePath: `/footage/${chapterId}`,
    });
    await testDb.insert(chapters).values({
      id: chapterId,
      videoId: `${chapterId}-video`,
      name: chapterId,
      order: "a0",
    });
    await testDb
      .insert(chapterLearningGoals)
      .values({ chapterId, learningGoalId });
  };

  it.effect("lists every Chapter serving the goal, on get and on list", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const goal = yield* svc.createLearningGoal(draft);
      yield* Effect.promise(() => makeChapterServing("chapter-1", goal.id));
      yield* Effect.promise(() => makeChapterServing("chapter-2", goal.id));

      const fetched = yield* svc.getLearningGoalById(goal.id);
      expect(new Set(fetched.chapterIds)).toEqual(
        new Set(["chapter-1", "chapter-2"])
      );

      const listed = yield* svc.listLearningGoalsByVersionId(draft);
      expect(new Set(listed[0]!.chapterIds)).toEqual(
        new Set(["chapter-1", "chapter-2"])
      );
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "leaves out an archived Chapter, and a Chapter of an archived Video",
    () =>
      Effect.gen(function* () {
        const draft = yield* Effect.promise(() => makeDraft());
        const svc = yield* LearningGoalOperationsService;
        const goal = yield* svc.createLearningGoal(draft);
        yield* Effect.promise(() => makeChapterServing("chapter-1", goal.id));
        yield* Effect.promise(() => makeChapterServing("chapter-2", goal.id));
        yield* Effect.promise(() => makeChapterServing("chapter-3", goal.id));
        yield* Effect.promise(async () => {
          await testDb
            .update(chapters)
            .set({ archived: true })
            .where(eq(chapters.id, "chapter-1"));
          await testDb
            .update(videos)
            .set({ archived: true })
            .where(eq(videos.id, "chapter-3-video"));
        });

        const fetched = yield* svc.getLearningGoalById(goal.id);
        expect(fetched.chapterIds).toEqual(["chapter-2"]);

        const listed = yield* svc.listLearningGoalsByVersionId(draft);
        expect(listed[0]!.chapterIds).toEqual(["chapter-2"]);
      }).pipe(Effect.provide(testLayer))
  );
});

describe("unlinkBeat", () => {
  /** A Beat, in its own Video, serving the given Learning Goal. */
  const makeBeatServing = async (beatId: string, learningGoalId: string) => {
    await testDb.insert(videos).values({
      id: `${beatId}-video`,
      title: `${beatId}.mp4`,
      originalFootagePath: `/footage/${beatId}`,
    });
    await testDb
      .insert(beats)
      .values({ id: beatId, videoId: `${beatId}-video`, order: "a0" });
    await testDb.insert(beatLearningGoals).values({ beatId, learningGoalId });
  };

  it.effect("removes just the one Beat's link, leaving others in place", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const goal = yield* svc.createLearningGoal(draft);
      yield* Effect.promise(() => makeBeatServing("beat-1", goal.id));
      yield* Effect.promise(() => makeBeatServing("beat-2", goal.id));

      yield* svc.unlinkBeat(goal.id, "beat-1");

      const rows = yield* Effect.promise(() =>
        testDb.query.beatLearningGoals.findMany({
          where: eq(beatLearningGoals.learningGoalId, goal.id),
        })
      );
      expect(rows.map((r) => r.beatId)).toEqual(["beat-2"]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "is the cleanup path for a Beat that has already been deleted",
    () =>
      Effect.gen(function* () {
        const draft = yield* Effect.promise(() => makeDraft());
        const svc = yield* LearningGoalOperationsService;
        const goal = yield* svc.createLearningGoal(draft);
        yield* Effect.promise(() => makeBeatServing("beat-1", goal.id));
        // The Beat is gone (archived) but its join row was left dangling —
        // exactly the bug report's scenario.
        yield* Effect.promise(() =>
          testDb
            .update(beats)
            .set({ archived: true })
            .where(eq(beats.id, "beat-1"))
        );
        yield* svc.unlinkBeat(goal.id, "beat-1");

        const row = yield* Effect.promise(() =>
          testDb.query.beatLearningGoals.findFirst({
            where: eq(beatLearningGoals.beatId, "beat-1"),
          })
        );
        expect(row).toBeUndefined();
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("is idempotent when the Beat was never linked", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const goal = yield* svc.createLearningGoal(draft);

      const updated = yield* svc.unlinkBeat(goal.id, "never-linked");

      expect(updated.id).toBe(goal.id);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("fails once the owning version is no longer a Draft", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const goal = yield* svc.createLearningGoal(draft);
      yield* Effect.promise(() => makeBeatServing("beat-1", goal.id));
      yield* Effect.promise(() => publish(draft));

      const result = yield* svc
        .unlinkBeat(goal.id, "beat-1")
        .pipe(Effect.either);
      expect(result._tag).toBe("Left");
    }).pipe(Effect.provide(testLayer))
  );
});
