import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { NodeContext } from "@effect/platform-node";
import { eq } from "drizzle-orm";
import { CourseOperationsService } from "@/services/db-course-operations.server";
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
import { nowMs, toDate } from "@/packages/clock";
import { writePlanningGoal } from "./planning-goal-writes.server";
import { loadPlanningSeed } from "./planning-seed.server";

const CHANGED_ELSEWHERE =
  "This Learning Goal changed elsewhere. Reload to see the latest.";

let testDb: TestDb;
let testLayer: Layer.Layer<
  | CourseOperationsService
  | LearningGoalOperationsService
  | LearningGoalDependencyOperationsService
  | LessonSectionOperationsService
  | PlanningDiagramOperationsService
  | NodeContext.NodeContext
>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = Layer.mergeAll(
    CourseOperationsService.Default,
    LearningGoalOperationsService.Default,
    LearningGoalDependencyOperationsService.Default,
    LessonSectionOperationsService.Default,
    PlanningDiagramOperationsService.Default,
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
  await testDb.insert(schema.courseVersions).values({
    id: "version-1",
    repoId: "course-1",
    name: "Draft",
    commitState: "draft",
  });
  await testDb.insert(schema.sections).values([
    { id: "s1", repoVersionId: "version-1", title: "Basics", order: 1 },
    { id: "s2", repoVersionId: "version-1", title: "Generics", order: 2 },
  ]);
  await testDb.insert(schema.learningGoals).values([
    { id: "a", sectionId: "s1", title: "Read a type", priority: 2, order: 1 },
    { id: "b", sectionId: "s1", title: "Write a type", priority: 2, order: 2 },
  ]);
});

const row = (id: string) =>
  Effect.promise(() =>
    testDb.query.learningGoals.findFirst({
      where: eq(schema.learningGoals.id, id),
    })
  );

describe("writePlanningGoal", () => {
  it.effect("renames, re-prioritises and moves a goal", () =>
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
      yield* writePlanningGoal("course-1", {
        type: "move",
        goalId: "a",
        sectionId: "s2",
      });

      expect(yield* row("a")).toMatchObject({
        title: "Read",
        priority: 1,
        sectionId: "s2",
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

  it.effect("creates a goal under the diagram's id, once", () =>
    Effect.gen(function* () {
      const goal = { id: "new-1", sectionId: "s2", title: "New", priority: 3 };

      yield* writePlanningGoal("course-1", { type: "create", goal });
      expect(
        yield* writePlanningGoal("course-1", { type: "create", goal })
      ).toEqual({
        ok: true,
      });

      expect(yield* row("new-1")).toMatchObject({
        sectionId: "s2",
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
        goal: { id: "a", sectionId: "s1", title: "Read a type", priority: 2 },
      });
      expect((yield* row("a"))?.archived).toBe(false);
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
        { type: "move", goalId: "a", sectionId: "s2" },
        { type: "rename", goalId: "never-existed", title: "x" },
      ] as const) {
        expect(yield* writePlanningGoal("course-1", write)).toEqual({
          ok: false,
          refused: CHANGED_ELSEWHERE,
        });
      }
      expect(yield* row("a")).toMatchObject({
        title: "Read a type",
        sectionId: "s1",
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses a Section that no longer exists", () =>
    Effect.gen(function* () {
      const answer = yield* writePlanningGoal("course-1", {
        type: "create",
        goal: { id: "new-1", sectionId: "gone", title: "New", priority: 2 },
      });

      expect(answer).toEqual({ ok: false, refused: CHANGED_ELSEWHERE });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "refuses an edit once the Course's Sections are in a Commit, not the Draft",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          testDb
            .update(schema.courseVersions)
            .set({ commitState: "published" })
            .where(eq(schema.courseVersions.id, "version-1"))
        );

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

describe("loadPlanningSeed", () => {
  it.effect("reads the goals the database has now, on every load", () =>
    Effect.gen(function* () {
      const first = yield* loadPlanningSeed("course-1");
      expect(first.seed.goals.map((g) => g.id)).toEqual(["a", "b"]);

      yield* Effect.promise(() =>
        testDb.insert(schema.learningGoals).values({
          id: "c",
          sectionId: "s2",
          title: "Made by the CLI",
          description: "Described by the CLI",
          order: 1,
        })
      );
      yield* Effect.promise(() =>
        testDb
          .update(schema.learningGoals)
          .set({ archived: true })
          .where(eq(schema.learningGoals.id, "a"))
      );

      const second = yield* loadPlanningSeed("course-1");
      expect(second.seed.goals).toEqual([
        {
          id: "b",
          sectionId: "s1",
          title: "Write a type",
          description: "",
          priority: 2,
        },
        {
          id: "c",
          sectionId: "s2",
          title: "Made by the CLI",
          description: "Described by the CLI",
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
          await testDb.insert(schema.courseVersions).values({
            id: "commit-1",
            repoId: "course-1",
            name: "Published",
            commitState: "committed",
            createdAt: toDate(nowMs() + 60_000),
          });
          await testDb.insert(schema.sections).values([
            { id: "old", repoVersionId: "commit-1", title: "Old", order: 1 },
            {
              id: "s0",
              repoVersionId: "version-1",
              title: "Intro",
              order: 0.5,
              rev: 3,
            },
          ]);
        });

        const loaded = yield* loadPlanningSeed("course-1");

        expect(loaded.seed.sections).toEqual([
          { id: "s0", title: "Intro" },
          { id: "s1", title: "Basics" },
          { id: "s2", title: "Generics" },
        ]);
        expect(loaded.draft).toEqual({
          id: "version-1",
          maxSectionOrder: 2,
          sectionRevs: { s0: 3, s1: 0, s2: 0 },
        });
      }).pipe(Effect.provide(testLayer))
  );
});
