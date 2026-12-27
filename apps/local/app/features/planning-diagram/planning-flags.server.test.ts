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
import { loadCoursePlanningFlags } from "./planning-flags.server";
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

describe("loadCoursePlanningFlags", () => {
  it.effect(
    "raises an Order Violation for a prerequisite in a later Lesson of the same Section and one in a later Section, and none for stored Lesson dependencies that disagree with the goals",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          testDb.insert(schema.learningGoals).values([
            {
              id: "d",
              commitId: "draft-1",
              lessonId: "l1",
              title: "D",
              order: 4,
            },
            {
              id: "e",
              commitId: "draft-1",
              lessonId: "l1",
              title: "E",
              order: 5,
            },
          ])
        );
        yield* Effect.promise(() =>
          testDb.insert(schema.learningGoalDependencies).values([
            { dependentId: "d", prerequisiteId: "b" },
            { dependentId: "e", prerequisiteId: "c" },
          ])
        );

        const flags = yield* loadCoursePlanningFlags("course-1", "draft-1");

        expect(flags).toEqual([
          {
            kind: "order-violation",
            goalId: "d",
            lessonId: "l1",
            sectionId: "s1",
            prerequisiteId: "b",
            prerequisiteLessonId: "l2",
            prerequisiteSectionId: "s1",
          },
          {
            kind: "order-violation",
            goalId: "e",
            lessonId: "l1",
            sectionId: "s1",
            prerequisiteId: "c",
            prerequisiteLessonId: "l3",
            prerequisiteSectionId: "s2",
          },
        ]);
      }).pipe(Effect.provide(testLayer))
  );
});
