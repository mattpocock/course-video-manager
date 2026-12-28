import { FIXTURE_BRANCH } from "@/test-utils/fixture-branch";
import { TargetBranch } from "@cvm/core/services/target-branch";
import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { NodeContext } from "@effect/platform-node";
import { eq } from "drizzle-orm";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { LearningGoalDependencyOperationsService } from "@/services/db-learning-goal-dependency-operations.server";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import * as schema from "@/db/schema";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { writePlanningDependency } from "./planning-dependency-writes.server";
import { savePlanningDiagramDocument } from "./planning-diagram-writes.server";
import { importPlanningLegacy } from "./planning-legacy-import.server";
import { loadPlanningSeed } from "./planning-seed.server";
import { ActingUser } from "@cvm/core/services/acting-user";
import { BranchBarService } from "@cvm/core/services/branch-bar.server";

let testDb: TestDb;
let testLayer: Layer.Layer<
  | CommitOperationsService
  | CourseOperationsService
  | LearningGoalOperationsService
  | LearningGoalDependencyOperationsService
  | LessonSectionOperationsService
  | PlanningDiagramOperationsService
  | BranchBarService
  | NodeContext.NodeContext
  | ActingUser
>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = Layer.mergeAll(
    ActingUser.test,
    Layer.succeed(TargetBranch, TargetBranch.named(FIXTURE_BRANCH)),
    CommitOperationsService.Default,
    CourseOperationsService.Default,
    LearningGoalOperationsService.Default,
    LearningGoalDependencyOperationsService.Default,
    LessonSectionOperationsService.Default,
    PlanningDiagramOperationsService.Default,
    BranchBarService.Default,
    NodeContext.layer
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
    id: "version-1",
    repoId: "course-1",
    name: "Draft",
    commitState: "draft",
  });
  await testDb.insert(schema.sections).values({
    id: "s1",
    commitId: "version-1",
    title: "Basics",
    order: 1,
  });
  await testDb.insert(schema.learningGoals).values([
    { id: "a", commitId: "version-1", title: "Read a type", order: 1 },
    { id: "b", commitId: "version-1", title: "Write a type", order: 2 },
    { id: "c", commitId: "version-1", title: "Infer a type", order: 3 },
  ]);
});

const ab = { prerequisiteId: "a", dependentId: "b" };
const bc = { prerequisiteId: "b", dependentId: "c" };
const ca = { prerequisiteId: "c", dependentId: "a" };

const doc = (name: string) => ({
  schema: { schemaVersion: 2 },
  store: { [`shape:${name}`]: { id: `shape:${name}` } },
});

const loaded = () =>
  loadPlanningSeed("course-1", FIXTURE_BRANCH).pipe(
    Effect.map((l) => ({
      dependencies: l.seed.dependencies,
      diagram: l.diagram,
    }))
  );

describe("importPlanningLegacy", () => {
  it.effect(
    "adds and removes the dependencies and saves the browser's layout",
    () =>
      Effect.gen(function* () {
        yield* writePlanningDependency("course-1", {
          type: "add-dependency",
          dependency: ca,
        });

        const answer = yield* importPlanningLegacy("course-1", {
          add: [ab, bc],
          remove: [ca],
          document: doc("browser"),
          rev: 0,
        });

        expect(answer).toEqual({
          ok: true,
          rev: 1,
          refusedLoops: [],
          notImported: [],
        });
        expect(yield* loaded()).toEqual({
          dependencies: [ab, bc],
          diagram: { document: doc("browser"), rev: 1 },
        });
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "reports a dependency that would close a loop, and imports the rest",
    () =>
      Effect.gen(function* () {
        const answer = yield* importPlanningLegacy("course-1", {
          add: [ab, bc, ca],
          remove: [],
          document: null,
          rev: 0,
        });

        expect(answer).toEqual({
          ok: true,
          rev: null,
          refusedLoops: [["c", "a", "b", "c"]],
          notImported: [],
        });
        expect(yield* loaded()).toEqual({
          dependencies: [ab, bc],
          diagram: { document: null, rev: 0 },
        });
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "reports a dependency on a goal deleted since, and imports the rest",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          testDb
            .update(schema.learningGoals)
            .set({ archived: true })
            .where(eq(schema.learningGoals.id, "c"))
        );

        const answer = yield* importPlanningLegacy("course-1", {
          add: [ab, bc, { prerequisiteId: "a", dependentId: "gone" }],
          remove: [],
          document: null,
          rev: 0,
        });

        expect(answer).toEqual({
          ok: true,
          rev: null,
          refusedLoops: [],
          notImported: [bc, { prerequisiteId: "a", dependentId: "gone" }],
        });
        expect((yield* loaded()).dependencies).toEqual([ab]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "a Stale Write on the layout aborts the import, writing nothing",
    () =>
      Effect.gen(function* () {
        yield* savePlanningDiagramDocument("course-1", {
          document: doc("laptop"),
          rev: 0,
        });
        yield* writePlanningDependency("course-1", {
          type: "add-dependency",
          dependency: ca,
        });

        const answer = yield* importPlanningLegacy("course-1", {
          add: [ab],
          remove: [ca],
          document: doc("desktop"),
          rev: 0,
        });

        expect(answer).toEqual({
          ok: false,
          refused:
            "This Planning Diagram changed elsewhere. Reload to see the latest.",
        });
        expect(yield* loaded()).toEqual({
          dependencies: [ca],
          diagram: { document: doc("laptop"), rev: 1 },
        });
      }).pipe(Effect.provide(testLayer))
  );
});
