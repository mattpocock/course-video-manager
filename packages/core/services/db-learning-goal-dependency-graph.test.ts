import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { LearningGoalDependencyOperationsService } from "./db-learning-goal-dependency-operations.server.js";
import { LearningGoalOperationsService } from "./db-learning-goal-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  courses,
  commits,
  learningGoals,
  lessons,
  sections,
} from "../db/schema.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
let testLayer: Layer.Layer<
  | LearningGoalDependencyOperationsService
  | LearningGoalOperationsService
  | ActingUser
>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = Layer.mergeAll(
    ActingUser.test,
    LearningGoalDependencyOperationsService.Default,
    LearningGoalOperationsService.Default
  ).pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const firstRow = async <T>(rows: Promise<T[]>): Promise<T> => {
  const [row] = await rows;
  if (row === undefined) throw new Error("Nothing was inserted");
  return row;
};

const makeDraft = (...sectionGoals: string[][]) =>
  Effect.promise(async () => {
    const course = await firstRow(
      testDb.insert(courses).values({ name: "course" }).returning()
    );
    const version = await firstRow(
      testDb
        .insert(commits)
        .values({ repoId: course.id, name: "v1" })
        .returning()
    );
    const ids = new Map<string, string>();
    const sectionIds: string[] = [];
    const lessonIds: string[] = [];
    let order = 0;
    for (const [i, titles] of sectionGoals.entries()) {
      const section = await firstRow(
        testDb
          .insert(sections)
          .values({ commitId: version.id, title: `S${i}`, order: i })
          .returning()
      );
      sectionIds.push(section.id);
      const lesson = await firstRow(
        testDb
          .insert(lessons)
          .values({ sectionId: section.id, title: `L${i}`, order: 1 })
          .returning()
      );
      lessonIds.push(lesson.id);
      for (const [j, title] of titles.entries()) {
        order += 1;
        const goal = await firstRow(
          testDb
            .insert(learningGoals)
            .values({
              commitId: version.id,
              lessonId: lesson.id,
              title,
              order,
              priority: j,
            })
            .returning()
        );
        ids.set(title, goal.id);
      }
    }
    const goal = (title: string) => {
      const id = ids.get(title);
      if (id === undefined) throw new Error(`No goal ${title}`);
      return id;
    };
    return { versionId: version.id, goal, sectionIds, lessonIds };
  });

const restore = (id: string, title: string) =>
  Effect.flatMap(LearningGoalOperationsService, (svc) =>
    svc.restoreLearningGoal({
      id,
      commitId: "unused",
      lessonId: null,
      title,
      priority: 1,
    })
  );

const titlesOf = (entries: readonly { title: string }[]) =>
  entries.map((e) => e.title);

describe("a version's graph", () => {
  it.effect(
    "lists live goals in Course order, each with its Lesson's Section, with their dependencies",
    () =>
      Effect.gen(function* () {
        const { versionId, goal, sectionIds, lessonIds } = yield* makeDraft(
          ["B", "A"],
          ["C"]
        );
        const deps = yield* LearningGoalDependencyOperationsService;
        yield* deps.addDependency(goal("C"), goal("A"));
        yield* deps.addDependency(goal("A"), goal("B"));

        const graph = yield* deps.getVersionGraph(versionId);

        expect(graph.goals).toEqual([
          {
            id: goal("B"),
            title: "B",
            priority: 0,
            lessonId: lessonIds[0],
            sectionId: sectionIds[0],
            sectionTitle: "S0",
          },
          {
            id: goal("A"),
            title: "A",
            priority: 1,
            lessonId: lessonIds[0],
            sectionId: sectionIds[0],
            sectionTitle: "S0",
          },
          {
            id: goal("C"),
            title: "C",
            priority: 0,
            lessonId: lessonIds[1],
            sectionId: sectionIds[1],
            sectionTitle: "S1",
          },
        ]);
        expect(graph.lessons).toEqual([
          { id: lessonIds[0], title: "L0", sectionId: sectionIds[0], order: 1 },
          { id: lessonIds[1], title: "L1", sectionId: sectionIds[1], order: 1 },
        ]);
        expect(graph.dependencies).toEqual(
          expect.arrayContaining([
            { dependentId: goal("C"), prerequisiteId: goal("A") },
            { dependentId: goal("A"), prerequisiteId: goal("B") },
          ])
        );
        expect(graph.dependencies).toHaveLength(2);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("leaves out archived goals and their edges", () =>
    Effect.gen(function* () {
      const { versionId, goal } = yield* makeDraft(["A", "B"], ["C"]);
      const deps = yield* LearningGoalDependencyOperationsService;
      const goalOps = yield* LearningGoalOperationsService;
      yield* deps.addDependency(goal("B"), goal("A"));
      yield* deps.addDependency(goal("C"), goal("B"));
      yield* goalOps.deleteLearningGoal(goal("B"));

      const graph = yield* deps.getVersionGraph(versionId);

      expect(titlesOf(graph.goals)).toEqual(["A", "C"]);
      expect(graph.dependencies).toEqual([]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("gives a goal with no Lesson no Section", () =>
    Effect.gen(function* () {
      const { versionId, goal } = yield* makeDraft(["A"]);
      const deps = yield* LearningGoalDependencyOperationsService;
      const goalOps = yield* LearningGoalOperationsService;
      yield* goalOps.setLearningGoalLesson(goal("A"), null);

      const graph = yield* deps.getVersionGraph(versionId);

      expect(graph.goals).toEqual([
        {
          id: goal("A"),
          title: "A",
          priority: 0,
          lessonId: null,
          sectionId: null,
          sectionTitle: null,
        },
      ]);
    }).pipe(Effect.provide(testLayer))
  );
});

describe("restoring an archived goal", () => {
  it.effect("brings back its dependencies and reports no loops", () =>
    Effect.gen(function* () {
      const { goal } = yield* makeDraft(["A", "B"]);
      const deps = yield* LearningGoalDependencyOperationsService;
      const goalOps = yield* LearningGoalOperationsService;
      yield* deps.addDependency(goal("B"), goal("A"));
      yield* goalOps.deleteLearningGoal(goal("B"));

      const restored = yield* restore(goal("B"), "B");

      expect(restored.archived).toBe(false);
      expect(restored.refusedLoops).toEqual([]);
      const b = yield* deps.listDependencies(goal("B"));
      expect(titlesOf(b.dependencies)).toEqual(["A"]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "deletes a dependency that would now close a loop, and names the loop",
    () =>
      Effect.gen(function* () {
        const { goal } = yield* makeDraft(["A", "B", "C"]);
        const deps = yield* LearningGoalDependencyOperationsService;
        const goalOps = yield* LearningGoalOperationsService;
        yield* deps.addDependency(goal("B"), goal("A"));
        yield* deps.addDependency(goal("C"), goal("B"));
        yield* goalOps.deleteLearningGoal(goal("B"));
        yield* deps.addDependency(goal("A"), goal("C"));

        const restored = yield* restore(goal("B"), "B");

        expect(restored.refusedLoops).toEqual([
          [goal("B"), goal("C"), goal("A"), goal("B")],
        ]);
        const b = yield* deps.listDependencies(goal("B"));
        expect(titlesOf(b.dependencies)).toEqual(["A"]);
        expect(b.dependents).toEqual([]);
        yield* goalOps.deleteLearningGoal(goal("A"));
        const c = yield* deps.listDependencies(goal("C"));
        expect(c.dependencies).toEqual([]);
      }).pipe(Effect.provide(testLayer))
  );
});
