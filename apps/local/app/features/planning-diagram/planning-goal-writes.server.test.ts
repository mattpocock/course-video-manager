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
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import * as schema from "@/db/schema";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { nowMs, toDate } from "@/packages/clock";
import { writePlanningGoal } from "./planning-goal-writes.server";
import { loadPlanningSeed } from "./planning-seed.server";
import { ActingUser } from "@cvm/core/services/acting-user";
import { BranchBarService } from "@cvm/core/services/branch-bar.server";

const CHANGED_ELSEWHERE =
  "This Learning Goal changed elsewhere. Reload to see the latest.";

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
  await testDb.insert(schema.sections).values([
    { id: "s1", commitId: "version-1", title: "Basics", order: 1 },
    { id: "s2", commitId: "version-1", title: "Generics", order: 2 },
  ]);
  await testDb.insert(schema.lessons).values([
    { id: "l1", sectionId: "s1", title: "Reading", order: 1 },
    { id: "l2", sectionId: "s2", title: "Generics", order: 1 },
  ]);
  const goal = (id: string, title: string, order: number) => ({
    id,
    commitId: "version-1",
    lessonId: "l1",
    title,
    priority: 2,
    order,
  });
  await testDb
    .insert(schema.learningGoals)
    .values([goal("a", "Read a type", 1), goal("b", "Write a type", 2)]);
});

const row = (id: string) =>
  Effect.promise(() =>
    testDb.query.learningGoals.findFirst({
      where: eq(schema.learningGoals.id, id),
    })
  );

describe("writePlanningGoal", () => {
  it.effect("renames and re-prioritises a goal, keeping its Lesson", () =>
    Effect.gen(function* () {
      expect(
        yield* writePlanningGoal("course-1", {
          type: "rename",
          goalId: "a",
          title: "Read",
        })
      ).toEqual({ ok: true });
      yield* writePlanningGoal("course-1", {
        type: "set-priority",
        goalId: "a",
        priority: 1,
      });

      expect(yield* row("a")).toMatchObject({
        title: "Read",
        priority: 1,
        lessonId: "l1",
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("writes a goal's description, and clears it", () =>
    Effect.gen(function* () {
      expect(
        yield* writePlanningGoal("course-1", {
          type: "set-description",
          goalId: "a",
          description: "Spot a synthetic annotation\nand read it aloud",
        })
      ).toEqual({ ok: true });
      expect(yield* row("a")).toMatchObject({
        title: "Read a type",
        description: "Spot a synthetic annotation\nand read it aloud",
      });

      yield* writePlanningGoal("course-1", {
        type: "set-description",
        goalId: "a",
        description: "",
      });
      expect((yield* row("a"))?.description).toBe("");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "creates a Lesson-less goal in the Draft under the diagram's id, once",
    () =>
      Effect.gen(function* () {
        const goal = {
          id: "new-1",
          lessonId: null,
          sectionId: null,
          title: "New",
          priority: 3,
        };

        yield* writePlanningGoal("course-1", { type: "create", goal });
        expect(
          yield* writePlanningGoal("course-1", { type: "create", goal })
        ).toEqual({
          ok: true,
        });

        expect(yield* row("new-1")).toMatchObject({
          commitId: "version-1",
          lessonId: null,
          title: "New",
          priority: 3,
          archived: false,
        });
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("deletes a goal and brings it back", () =>
    Effect.gen(function* () {
      yield* writePlanningGoal("course-1", { type: "delete", goalId: "a" });
      expect((yield* row("a"))?.archived).toBe(true);

      yield* writePlanningGoal("course-1", {
        type: "restore",
        goal: {
          id: "a",
          lessonId: "l1",
          sectionId: "s1",
          title: "Read a type",
          priority: 2,
        },
      });
      expect(yield* row("a")).toMatchObject({
        archived: false,
        lessonId: "l1",
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("restores a goal whose Lesson was deleted with no Lesson", () =>
    Effect.gen(function* () {
      yield* writePlanningGoal("course-1", { type: "delete", goalId: "a" });
      yield* Effect.flatMap(LessonSectionOperationsService, (lessons) =>
        lessons.deleteLesson("l1")
      );

      yield* writePlanningGoal("course-1", {
        type: "restore",
        goal: {
          id: "a",
          lessonId: "l1",
          sectionId: "s1",
          title: "Read a type",
          priority: 2,
        },
      });

      expect(yield* row("a")).toMatchObject({
        archived: false,
        lessonId: null,
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses to edit a goal deleted elsewhere", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() =>
        testDb
          .update(schema.learningGoals)
          .set({ archived: true })
          .where(eq(schema.learningGoals.id, "a"))
      );

      for (const write of [
        { type: "rename", goalId: "a", title: "x" },
        { type: "set-priority", goalId: "a", priority: 1 },
        { type: "set-description", goalId: "a", description: "x" },
        { type: "rename", goalId: "never-existed", title: "x" },
      ] as const) {
        expect(yield* writePlanningGoal("course-1", write)).toEqual({
          ok: false,
          refused: CHANGED_ELSEWHERE,
        });
      }
      expect(yield* row("a")).toMatchObject({
        title: "Read a type",
        lessonId: "l1",
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("puts a goal in another Lesson, and in none", () =>
    Effect.gen(function* () {
      expect(
        yield* writePlanningGoal("course-1", {
          type: "set-lesson",
          goalId: "a",
          lessonId: "l2",
        })
      ).toEqual({ ok: true });
      expect((yield* row("a"))?.lessonId).toBe("l2");

      yield* writePlanningGoal("course-1", {
        type: "set-lesson",
        goalId: "b",
        lessonId: null,
      });
      expect((yield* row("b"))?.lessonId).toBeNull();
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "swaps two goals: each takes the other's Lesson and dependencies",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          testDb
            .update(schema.learningGoals)
            .set({ lessonId: "l2" })
            .where(eq(schema.learningGoals.id, "b"))
        );
        yield* Effect.flatMap(LearningGoalDependencyOperationsService, (d) =>
          d.addDependency("b", "a")
        );

        expect(
          yield* writePlanningGoal("course-1", {
            type: "swap",
            goalId: "a",
            otherGoalId: "b",
          })
        ).toEqual({ ok: true });

        expect((yield* row("a"))?.lessonId).toBe("l2");
        expect((yield* row("b"))?.lessonId).toBe("l1");
        const { seed } = yield* loadPlanningSeed("course-1", FIXTURE_BRANCH);
        expect(seed.dependencies).toEqual([
          { prerequisiteId: "b", dependentId: "a" },
        ]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses to swap with a goal deleted elsewhere", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() =>
        testDb
          .update(schema.learningGoals)
          .set({ archived: true })
          .where(eq(schema.learningGoals.id, "b"))
      );

      for (const [goalId, otherGoalId] of [
        ["a", "b"],
        ["b", "a"],
        ["a", "never-existed"],
      ] as const) {
        expect(
          yield* writePlanningGoal("course-1", {
            type: "swap",
            goalId,
            otherGoalId,
          })
        ).toEqual({ ok: false, refused: CHANGED_ELSEWHERE });
      }
      expect((yield* row("a"))?.lessonId).toBe("l1");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses to put a goal in a Lesson deleted elsewhere", () =>
    Effect.gen(function* () {
      yield* Effect.flatMap(LessonSectionOperationsService, (lessons) =>
        lessons.deleteLesson("l2")
      );

      const answer = yield* writePlanningGoal("course-1", {
        type: "set-lesson",
        goalId: "a",
        lessonId: "l2",
      });

      expect(answer).toEqual({
        ok: false,
        refused: "This Lesson changed elsewhere. Reload to see the latest.",
      });
      expect((yield* row("a"))?.lessonId).toBe("l1");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses to create a goal in a Course with no Draft", () =>
    Effect.gen(function* () {
      const answer = yield* writePlanningGoal("no-such-course", {
        type: "create",
        goal: {
          id: "new-1",
          lessonId: null,
          sectionId: null,
          title: "New",
          priority: 2,
        },
      });

      expect(answer).toEqual({ ok: false, refused: CHANGED_ELSEWHERE });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses an edit to another Course's goal", () =>
    Effect.gen(function* () {
      const answer = yield* writePlanningGoal("other-course", {
        type: "rename",
        goalId: "a",
        title: "Hijacked",
      });

      expect(answer).toEqual({ ok: false, refused: CHANGED_ELSEWHERE });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "refuses an edit once the Course's Sections are in a Commit, not the Draft",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(async () => {
          const [committed] = await testDb
            .update(schema.commits)
            .set({ commitState: "published" })
            .where(eq(schema.commits.id, "version-1"))
            .returning();
          await testDb.insert(schema.commits).values({
            id: "version-2",
            repoId: "course-1",
            name: "Draft",
            commitState: "draft",
            branchId: committed?.branchId,
          });
        });

        const answer = yield* writePlanningGoal("course-1", {
          type: "rename",
          goalId: "a",
          title: "x",
        });

        expect(answer.ok).toBe(false);
        expect(yield* row("a")).toMatchObject({ title: "Read a type" });
      }).pipe(Effect.provide(testLayer))
  );
});

const withoutLineage = <T extends { lineageId?: string }>(rows: readonly T[]) =>
  rows.map(({ lineageId, ...row }) => {
    expect(typeof lineageId).toBe("string");
    return row;
  });

describe("loadPlanningSeed", () => {
  it.effect("reads the goals the database has now, on every load", () =>
    Effect.gen(function* () {
      const first = yield* loadPlanningSeed("course-1", FIXTURE_BRANCH);
      expect(first.seed.goals.map((g) => g.id)).toEqual(["a", "b"]);

      yield* Effect.promise(() =>
        testDb.insert(schema.learningGoals).values([
          {
            id: "c",
            commitId: "version-1",
            lessonId: "l2",
            title: "Made by the CLI",
            description: "Described by the CLI",
            order: 3,
          },
          {
            id: "d",
            commitId: "version-1",
            title: "No Lesson yet",
            order: 4,
          },
        ])
      );
      yield* Effect.promise(() =>
        testDb
          .update(schema.learningGoals)
          .set({ archived: true })
          .where(eq(schema.learningGoals.id, "a"))
      );

      const second = yield* loadPlanningSeed("course-1", FIXTURE_BRANCH);
      expect(withoutLineage(second.seed.goals)).toEqual([
        {
          id: "b",
          lessonId: "l1",
          sectionId: "s1",
          title: "Write a type",
          description: "",
          priority: 2,
        },
        {
          id: "c",
          lessonId: "l2",
          sectionId: "s2",
          title: "Made by the CLI",
          description: "Described by the CLI",
          priority: 2,
        },
        {
          id: "d",
          lessonId: null,
          sectionId: null,
          title: "No Lesson yet",
          description: "",
          priority: 2,
        },
      ]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "reads the Draft's Sections in order, with what a new Section and a rename need",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(async () => {
          await testDb.insert(schema.commits).values({
            id: "commit-1",
            repoId: "course-1",
            name: "Published",
            commitState: "committed",
            createdAt: toDate(nowMs() + 60_000),
          });
          await testDb.insert(schema.sections).values([
            { id: "old", commitId: "commit-1", title: "Old", order: 1 },
            {
              id: "s0",
              commitId: "version-1",
              title: "Intro",
              order: 0.5,
              rev: 3,
            },
          ]);
        });

        const loaded = yield* loadPlanningSeed("course-1", FIXTURE_BRANCH);

        expect(withoutLineage(loaded.seed.sections)).toEqual([
          { id: "s0", title: "Intro" },
          { id: "s1", title: "Basics" },
          { id: "s2", title: "Generics" },
        ]);
        expect(loaded.draft).toEqual({
          id: "version-1",
          maxSectionOrder: 2,
          sectionRevs: { s0: 3, s1: 0, s2: 0 },
          lessonRevs: { l1: 0, l2: 0 },
        });
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "reads the Draft's live Lessons in Section then Lesson order, with their priority and what a write needs",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(async () => {
          await testDb.insert(schema.lessons).values([
            {
              id: "l0",
              sectionId: "s1",
              title: "Before reading",
              order: 0.5,
              rev: 4,
              priority: 1,
            },
            {
              id: "gone",
              sectionId: "s1",
              title: "Archived",
              order: 3,
              archived: true,
            },
          ]);
        });

        const loaded = yield* loadPlanningSeed("course-1", FIXTURE_BRANCH);

        expect(withoutLineage(loaded.seed.lessons)).toEqual([
          {
            id: "l0",
            sectionId: "s1",
            title: "Before reading",
            priority: 1,
          },
          {
            id: "l1",
            sectionId: "s1",
            title: "Reading",
            priority: 2,
          },
          {
            id: "l2",
            sectionId: "s2",
            title: "Generics",
            priority: 2,
          },
        ]);
        expect(loaded.draft?.lessonRevs).toEqual({ l0: 4, l1: 0, l2: 0 });
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "reads each Lesson's live Videos in title order, by full title",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          testDb.insert(schema.videos).values([
            {
              id: "v2",
              lessonId: "l1",
              title: "02-solution",
              originalFootagePath: "",
            },
            {
              id: "v1",
              lessonId: "l1",
              title: "01-problem",
              originalFootagePath: "",
            },
            {
              id: "gone",
              lessonId: "l1",
              title: "00-archived",
              originalFootagePath: "",
              archived: true,
            },
          ])
        );

        const loaded = yield* loadPlanningSeed("course-1", FIXTURE_BRANCH);

        expect(loaded.videos).toEqual({
          l1: [
            { id: "v1", title: "01-problem" },
            { id: "v2", title: "02-solution" },
          ],
          l2: [],
        });
      }).pipe(Effect.provide(testLayer))
  );
});
