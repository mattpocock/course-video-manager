import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { LearningGoalDependencyOperationsService } from "@/services/db-learning-goal-dependency-operations.server";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import * as schema from "@/db/schema";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import {
  loadCoursePlanningFlags,
  syncLessonDependencies,
} from "./planning-flags.server";
import { ActingUser } from "@cvm/core/services/acting-user";

let testDb: TestDb;
let testLayer: Layer.Layer<
  | LearningGoalOperationsService
  | LearningGoalDependencyOperationsService
  | LessonSectionOperationsService
  | PlanningDiagramOperationsService
  | ActingUser
>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = Layer.mergeAll(
    ActingUser.test,
    LearningGoalOperationsService.Default,
    LearningGoalDependencyOperationsService.Default,
    LessonSectionOperationsService.Default,
    PlanningDiagramOperationsService.Default
  ).pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  await testDb
    .insert(schema.courses)
    .values({ id: "course-1", name: "Synthetic course" });
  await testDb.insert(schema.commits).values({
    id: "draft-1",
    repoId: "course-1",
    name: "Draft",
    commitState: "draft",
  });
  await testDb.insert(schema.sections).values([
    { id: "s1", commitId: "draft-1", title: "01-one", order: 1 },
    { id: "s2", commitId: "draft-1", title: "02-two", order: 2 },
  ]);
  await testDb.insert(schema.lessons).values([
    { id: "l1", sectionId: "s1", title: "One", order: 1, dependencies: ["l3"] },
    { id: "l2", sectionId: "s1", title: "Two", order: 2 },
    {
      id: "l3",
      sectionId: "s2",
      title: "Three",
      order: 1,
      dependencies: ["l2"],
    },
  ]);
  await testDb.insert(schema.learningGoals).values([
    { id: "a", commitId: "draft-1", lessonId: "l1", title: "A", order: 1 },
    { id: "b", commitId: "draft-1", lessonId: "l2", title: "B", order: 2 },
    { id: "c", commitId: "draft-1", lessonId: "l3", title: "C", order: 3 },
  ]);
  await testDb.insert(schema.learningGoalDependencies).values([
    { dependentId: "c", prerequisiteId: "a" },
    { dependentId: "c", prerequisiteId: "b" },
    { dependentId: "b", prerequisiteId: "a" },
  ]);
});

const storedDependencies = Effect.gen(function* () {
  const lessons = yield* LessonSectionOperationsService;
  const rows = yield* Effect.forEach(["l1", "l2", "l3"], (id) =>
    lessons.getLessonById(id)
  );
  return Object.fromEntries(
    rows.map((l) => [l.id, { dependencies: l.dependencies ?? [], rev: l.rev }])
  );
});

describe("syncLessonDependencies", () => {
  it.effect(
    "writes the implied Lesson Dependencies, then changes nothing",
    () =>
      Effect.gen(function* () {
        const before = yield* storedDependencies;

        const first = yield* syncLessonDependencies("draft-1");

        expect(first).toEqual({ updatedLessonIds: ["l1", "l2", "l3"] });
        const after = yield* storedDependencies;
        expect(after).toEqual({
          l1: { dependencies: [], rev: (before.l1?.rev ?? 0) + 1 },
          l2: { dependencies: ["l1"], rev: (before.l2?.rev ?? 0) + 1 },
          l3: { dependencies: ["l1", "l2"], rev: (before.l3?.rev ?? 0) + 1 },
        });
        const flags = yield* loadCoursePlanningFlags("course-1", "draft-1");
        expect(flags).toEqual([]);

        const second = yield* syncLessonDependencies("draft-1");

        expect(second).toEqual({ updatedLessonIds: [] });
        expect(yield* storedDependencies).toEqual(after);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("leaves a Lesson that holds no goal alone", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() =>
        testDb.insert(schema.lessons).values({
          id: "l4",
          sectionId: "s2",
          title: "Four",
          order: 2,
          dependencies: ["l1"],
        })
      );

      const result = yield* syncLessonDependencies("draft-1");

      expect(result).toEqual({ updatedLessonIds: ["l1", "l2", "l3"] });
      const lessons = yield* LessonSectionOperationsService;
      const l4 = yield* lessons.getLessonById("l4");
      expect(l4.dependencies).toEqual(["l1"]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("leaves an archived Lesson alone", () =>
    Effect.gen(function* () {
      yield* LessonSectionOperationsService.pipe(
        Effect.flatMap((lessons) => lessons.deleteLesson("l1"))
      );

      const result = yield* syncLessonDependencies("draft-1");

      expect(result).toEqual({ updatedLessonIds: [] });
      const after = yield* storedDependencies;
      expect(after.l1?.dependencies).toEqual(["l3"]);
      expect(after.l3?.dependencies).toEqual(["l2"]);
    }).pipe(Effect.provide(testLayer))
  );
});
