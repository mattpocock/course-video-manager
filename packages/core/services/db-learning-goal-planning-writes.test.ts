import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { eq } from "drizzle-orm";
import { LearningGoalOperationsService } from "./db-learning-goal-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { courses, commits, lessons, sections } from "../db/schema.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
let testLayer: Layer.Layer<LearningGoalOperationsService | ActingUser>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = LearningGoalOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb))),
    Layer.merge(ActingUser.test)
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const makeDraft = async () => {
  const [course] = await testDb
    .insert(courses)
    .values({ name: "course" })
    .returning();
  if (!course) throw new Error("No course");
  const [version] = await testDb
    .insert(commits)
    .values({ repoId: course.id, name: "v1", commitState: "draft" })
    .returning();
  if (!version) throw new Error("No version");
  await testDb
    .insert(sections)
    .values({ id: "section-1", commitId: version.id, order: 1 });
  await testDb
    .insert(lessons)
    .values({ id: "lesson-1", sectionId: "section-1", order: 1 });
  return version.id;
};

const publish = async (versionId: string) => {
  await testDb
    .update(commits)
    .set({ commitState: "published" })
    .where(eq(commits.id, versionId));
};

const archiveLesson = (lessonId: string) =>
  testDb
    .update(lessons)
    .set({ archived: true })
    .where(eq(lessons.id, lessonId));

describe("createLearningGoal under a chosen id", () => {
  it.effect("keeps the id the caller chose", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(makeDraft);
      const svc = yield* LearningGoalOperationsService;

      const goal = yield* svc.createLearningGoal(
        draft,
        null,
        { title: "Chosen" },
        null,
        { id: "goal-chosen" }
      );

      expect(goal.id).toBe("goal-chosen");
      const fetched = yield* svc.getLearningGoalById("goal-chosen");
      expect(fetched.title).toBe("Chosen");
    }).pipe(Effect.provide(testLayer))
  );
});

describe("restoreLearningGoal", () => {
  it.effect(
    "brings an archived goal back under its id, after every goal in the Course",
    () =>
      Effect.gen(function* () {
        const draft = yield* Effect.promise(makeDraft);
        const svc = yield* LearningGoalOperationsService;
        const restored = yield* svc.createLearningGoal(draft, null, {
          title: "Back again",
        });
        yield* svc.deleteLearningGoal(restored.id);
        const later = yield* svc.createLearningGoal(draft);

        yield* svc.restoreLearningGoal({
          id: restored.id,
          commitId: draft,
          lessonId: null,
          title: "Back again",
          priority: 2,
        });

        const listed = yield* svc.listLearningGoalsByVersionId(draft);
        expect(listed.map((g) => g.id)).toEqual([later.id, restored.id]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("keeps the goal's Lesson while that Lesson is live", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(makeDraft);
      const svc = yield* LearningGoalOperationsService;
      const goal = yield* svc.createLearningGoal(draft, "lesson-1");
      yield* svc.deleteLearningGoal(goal.id);

      const restored = yield* svc.restoreLearningGoal({
        id: goal.id,
        commitId: draft,
        lessonId: "lesson-1",
        title: "",
        priority: 2,
      });

      expect(restored).toMatchObject({
        lessonId: "lesson-1",
        sectionId: "section-1",
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("comes back with no Lesson once its Lesson is archived", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(makeDraft);
      const svc = yield* LearningGoalOperationsService;
      const goal = yield* svc.createLearningGoal(draft, "lesson-1");
      yield* svc.deleteLearningGoal(goal.id);
      yield* Effect.promise(() => archiveLesson("lesson-1"));

      const restored = yield* svc.restoreLearningGoal({
        id: goal.id,
        commitId: draft,
        lessonId: "lesson-1",
        title: "",
        priority: 2,
      });

      expect(restored).toMatchObject({
        archived: false,
        lessonId: null,
        sectionId: null,
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("creates the goal under its id when no row has it", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(makeDraft);
      const svc = yield* LearningGoalOperationsService;

      yield* svc.restoreLearningGoal({
        id: "never-saved",
        commitId: draft,
        lessonId: "lesson-1",
        title: "Never saved",
        description: "Kept",
        priority: 1,
      });

      const fetched = yield* svc.getLearningGoalById("never-saved");
      expect(fetched).toMatchObject({
        title: "Never saved",
        description: "Kept",
        priority: 1,
        archived: false,
        commitId: draft,
        lessonId: "lesson-1",
        sectionId: "section-1",
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "creates a goal with no row Lesson-less when its Lesson is archived",
    () =>
      Effect.gen(function* () {
        const draft = yield* Effect.promise(makeDraft);
        yield* Effect.promise(() => archiveLesson("lesson-1"));
        const svc = yield* LearningGoalOperationsService;

        const restored = yield* svc.restoreLearningGoal({
          id: "never-saved",
          commitId: draft,
          lessonId: "lesson-1",
          title: "Never saved",
          priority: 1,
        });

        expect(restored.lessonId).toBeNull();
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("leaves a live goal as it is", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(makeDraft);
      const svc = yield* LearningGoalOperationsService;
      const live = yield* svc.createLearningGoal(draft, null, {
        title: "Live",
      });

      yield* svc.restoreLearningGoal({
        id: live.id,
        commitId: draft,
        lessonId: "lesson-1",
        title: "Something else",
        priority: 3,
      });

      const fetched = yield* svc.getLearningGoalById(live.id);
      expect(fetched).toMatchObject({
        title: "Live",
        order: live.order,
        lessonId: null,
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("fails once the owning version is no longer a Draft", () =>
    Effect.gen(function* () {
      const draft = yield* Effect.promise(makeDraft);
      const svc = yield* LearningGoalOperationsService;
      const goal = yield* svc.createLearningGoal(draft);
      yield* svc.deleteLearningGoal(goal.id);
      yield* Effect.promise(() => publish(draft));

      const result = yield* svc
        .restoreLearningGoal({
          id: goal.id,
          commitId: draft,
          lessonId: null,
          title: "",
          priority: 2,
        })
        .pipe(Effect.either);
      expect(result._tag).toBe("Left");
    }).pipe(Effect.provide(testLayer))
  );
});
