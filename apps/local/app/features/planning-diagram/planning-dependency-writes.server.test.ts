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
import { writePlanningGoal } from "./planning-goal-writes.server";
import { loadPlanningSeed } from "./planning-seed.server";
import { ActingUser } from "@cvm/core/services/acting-user";
import { BranchBarService } from "@cvm/core/services/branch-bar.server";

const CHANGED_ELSEWHERE = {
  ok: false,
  refused: "This Learning Goal changed elsewhere. Reload to see the latest.",
};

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
  await testDb.insert(schema.courses).values([
    { id: "course-1", name: "Synthetic course" },
    { id: "course-2", name: "Other synthetic course" },
  ]);
  await testDb.insert(schema.commits).values([
    {
      id: "version-1",
      repoId: "course-1",
      name: "Draft",
      commitState: "draft",
    },
    {
      id: "version-2",
      repoId: "course-2",
      name: "Draft",
      commitState: "draft",
    },
  ]);
  await testDb.insert(schema.sections).values([
    { id: "s1", commitId: "version-1", title: "Basics", order: 1 },
    { id: "other", commitId: "version-2", title: "Other", order: 1 },
  ]);
  await testDb.insert(schema.learningGoals).values([
    { id: "a", commitId: "version-1", title: "Read a type", order: 1 },
    { id: "b", commitId: "version-1", title: "Write a type", order: 2 },
    { id: "c", commitId: "version-1", title: "Infer a type", order: 3 },
    { id: "x", commitId: "version-2", title: "Elsewhere", order: 1 },
    { id: "y", commitId: "version-2", title: "Elsewhere too", order: 2 },
  ]);
});

const ab = { prerequisiteId: "a", dependentId: "b" };
const bc = { prerequisiteId: "b", dependentId: "c" };

const add = (dependency: { prerequisiteId: string; dependentId: string }) =>
  writePlanningDependency("course-1", {
    type: "add-dependency",
    dependency,
  });

const dependencies = () =>
  loadPlanningSeed("course-1", FIXTURE_BRANCH).pipe(
    Effect.map((l) => l.seed.dependencies)
  );

const archive = (goalId: string) =>
  Effect.promise(() =>
    testDb
      .update(schema.learningGoals)
      .set({ archived: true })
      .where(eq(schema.learningGoals.id, goalId))
  );

describe("writePlanningDependency", () => {
  it.effect("saves an arrow drawn between two goals, and removes it", () =>
    Effect.gen(function* () {
      expect(yield* add(ab)).toEqual({ ok: true });
      expect(yield* dependencies()).toEqual([ab]);

      expect(
        yield* writePlanningDependency("course-1", {
          type: "remove-dependency",
          dependency: ab,
        })
      ).toEqual({ ok: true });
      expect(yield* dependencies()).toEqual([]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses a loop, naming it", () =>
    Effect.gen(function* () {
      yield* add(ab);
      yield* add(bc);

      expect(yield* add({ prerequisiteId: "c", dependentId: "a" })).toEqual({
        ok: false,
        loop: ["c", "a", "b", "c"],
      });
      expect(yield* add({ prerequisiteId: "a", dependentId: "a" })).toEqual({
        ok: false,
        loop: ["a", "a"],
      });
      expect(yield* dependencies()).toEqual([ab, bc]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "refuses an arrow to a goal deleted elsewhere, or never saved",
    () =>
      Effect.gen(function* () {
        yield* add(bc);
        yield* archive("b");

        expect(yield* add(ab)).toEqual(CHANGED_ELSEWHERE);
        expect(
          yield* writePlanningDependency("course-1", {
            type: "remove-dependency",
            dependency: bc,
          })
        ).toEqual(CHANGED_ELSEWHERE);
        expect(
          yield* add({ prerequisiteId: "a", dependentId: "gone" })
        ).toEqual(CHANGED_ELSEWHERE);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "refuses an arrow once the goals are in a Commit, not the Draft",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(async () => {
          const [committed] = await testDb
            .update(schema.commits)
            .set({ commitState: "published" })
            .where(eq(schema.commits.id, "version-1"))
            .returning();
          await testDb.insert(schema.commits).values({
            id: "version-3",
            repoId: "course-1",
            name: "Draft",
            commitState: "draft",
            branchId: committed?.branchId,
          });
        });

        const answer = yield* add(ab);

        expect(answer.ok).toBe(false);
        expect("refused" in answer).toBe(true);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses goals that aren't in the Course in the URL", () =>
    Effect.gen(function* () {
      expect(yield* add({ prerequisiteId: "x", dependentId: "y" })).toEqual(
        CHANGED_ELSEWHERE
      );
      expect(yield* add({ prerequisiteId: "a", dependentId: "x" })).toEqual(
        CHANGED_ELSEWHERE
      );
      const rows = yield* Effect.promise(() =>
        testDb.select().from(schema.learningGoalDependencies)
      );
      expect(rows).toEqual([]);
    }).pipe(Effect.provide(testLayer))
  );
});

describe("writePlanningGoal and dependencies", () => {
  it.effect("refuses a goal edit for a goal in another Course", () =>
    Effect.gen(function* () {
      for (const write of [
        { type: "rename", goalId: "x", title: "Hijacked" },
        { type: "delete", goalId: "x" },
        {
          type: "create",
          goal: {
            id: "x",
            lessonId: null,
            sectionId: null,
            title: "Hijacked",
            priority: 2,
          },
        },
      ] as const) {
        expect(yield* writePlanningGoal("course-1", write)).toEqual(
          CHANGED_ELSEWHERE
        );
      }
      const x = yield* Effect.promise(() =>
        testDb.query.learningGoals.findFirst({
          where: eq(schema.learningGoals.id, "x"),
        })
      );
      expect(x).toMatchObject({ title: "Elsewhere", archived: false });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "deleting a goal keeps its arrows for the restore, which names any loop it refused",
    () =>
      Effect.gen(function* () {
        yield* add(ab);
        yield* add(bc);
        yield* writePlanningGoal("course-1", { type: "delete", goalId: "b" });
        expect(yield* dependencies()).toEqual([]);
        yield* add({ prerequisiteId: "c", dependentId: "a" });

        const answer = yield* writePlanningGoal("course-1", {
          type: "restore",
          goal: {
            id: "b",
            lessonId: null,
            sectionId: null,
            title: "Write a type",
            priority: 2,
          },
        });

        expect(answer).toEqual({
          ok: true,
          refusedLoops: [["b", "c", "a", "b"]],
        });
        expect(yield* dependencies()).toEqual(
          expect.arrayContaining([
            ab,
            { prerequisiteId: "c", dependentId: "a" },
          ])
        );
        expect(yield* dependencies()).toHaveLength(2);
      }).pipe(Effect.provide(testLayer))
  );
});
