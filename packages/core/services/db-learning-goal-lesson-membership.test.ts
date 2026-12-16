import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { LearningGoalOperationsService } from "./db-learning-goal-operations.server.js";
import { LessonSectionOperationsService } from "./db-lesson-section-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  courses,
  commits,
  lessons,
  sections,
  type DraftOrCommitState,
} from "../db/schema.js";
import { eq } from "drizzle-orm";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
let testLayer: Layer.Layer<
  LearningGoalOperationsService | LessonSectionOperationsService | ActingUser
>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;

  testLayer = Layer.mergeAll(
    ActingUser.test,
    LearningGoalOperationsService.Default,
    LessonSectionOperationsService.Default
  ).pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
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
    .insert(commits)
    .values({ id: versionId, repoId: courseId, name: "v1", commitState });
  await testDb.insert(sections).values([
    { id: "section-1", commitId: versionId, order: 1 },
    { id: "section-2", commitId: versionId, order: 2 },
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
  await testDb.insert(commits).values({
    id: versionId,
    repoId: courseId,
    name: "v1",
    commitState: "draft",
  });
  await testDb
    .insert(sections)
    .values({ id: "other-section", commitId: versionId, order: 1 });
  await testDb
    .insert(lessons)
    .values({ id: "other-lesson", sectionId: "other-section", order: 1 });
  return versionId;
};

const publish = async (versionId: string) => {
  await testDb
    .update(commits)
    .set({ commitState: "published" })
    .where(eq(commits.id, versionId));
};

describe("setLearningGoalLesson", () => {
  it.effect("puts a goal in a Lesson, which gives it that Section", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const goal = yield* svc.createLearningGoal(draft);

      const moved = yield* svc.setLearningGoalLesson(goal.id, "lesson-3");

      expect(moved).toMatchObject({
        lessonId: "lesson-3",
        sectionId: "section-2",
        order: goal.order,
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("takes a goal out of its Lesson with null", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const goal = yield* svc.createLearningGoal(draft, "lesson-1");

      const freed = yield* svc.setLearningGoalLesson(goal.id, null);

      expect(freed).toMatchObject({ lessonId: null, sectionId: null });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses a Lesson from another Draft, or an archived one", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      yield* Effect.promise(() => makeOtherDraft());
      yield* Effect.promise(() =>
        testDb
          .update(lessons)
          .set({ archived: true })
          .where(eq(lessons.id, "lesson-2"))
      );
      const svc = yield* LearningGoalOperationsService;
      const goal = yield* svc.createLearningGoal(draft, "lesson-1");

      for (const lessonId of ["other-lesson", "lesson-2", "missing"]) {
        const error = yield* svc
          .setLearningGoalLesson(goal.id, lessonId)
          .pipe(Effect.flip);
        expect(error._tag).toBe("NotFoundError");
      }
      expect((yield* svc.getLearningGoalById(goal.id)).lessonId).toBe(
        "lesson-1"
      );
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("fails once the owning version is no longer a Draft", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const goal = yield* svc.createLearningGoal(draft);
      yield* Effect.promise(() => publish(draft));

      const error = yield* svc
        .setLearningGoalLesson(goal.id, "lesson-1")
        .pipe(Effect.flip);
      expect(error._tag).toBe("NotDraftError");
    }).pipe(Effect.provide(testLayer))
  );
});

describe("deleting a Lesson", () => {
  it.effect("frees its goals rather than deleting them", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const freed = yield* svc.createLearningGoal(draft, "lesson-1");
      const kept = yield* svc.createLearningGoal(draft, "lesson-2");

      const lessonOps = yield* LessonSectionOperationsService;
      yield* lessonOps.deleteLesson("lesson-1");

      expect(yield* svc.getLearningGoalById(freed.id)).toMatchObject({
        archived: false,
        lessonId: null,
        sectionId: null,
      });
      expect((yield* svc.getLearningGoalById(kept.id)).lessonId).toBe(
        "lesson-2"
      );
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("by archiving its Section, frees its goals too", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(() => makeDraft());
      const svc = yield* LearningGoalOperationsService;
      const freed = yield* svc.createLearningGoal(draft, "lesson-1");
      const kept = yield* svc.createLearningGoal(draft, "lesson-3");

      const lessonOps = yield* LessonSectionOperationsService;
      yield* lessonOps.archiveSection("section-1");

      expect((yield* svc.getLearningGoalById(freed.id)).lessonId).toBeNull();
      expect((yield* svc.getLearningGoalById(kept.id)).lessonId).toBe(
        "lesson-3"
      );
    }).pipe(Effect.provide(testLayer))
  );
});

describe("moving a goal in its Lesson", () => {
  it.effect(
    "before the first goal of its Lesson, lands between it and the goal before it in the Course",
    () =>
      Effect.gen(function* () {
        const draft = yield* Effect.promise(() => makeDraft());
        const svc = yield* LearningGoalOperationsService;
        const elsewhere = yield* svc.createLearningGoal(draft, "lesson-2");
        const first = yield* svc.createLearningGoal(draft, "lesson-1");
        const moving = yield* svc.createLearningGoal(draft, "lesson-1");

        const moved = yield* svc.moveLearningGoal(moving.id, first.id);

        expect(moved.order).toBeGreaterThan(elsewhere.order);
        expect(moved.order).toBeLessThan(first.order);
      }).pipe(Effect.provide(testLayer))
  );
});
