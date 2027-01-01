import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { eq } from "drizzle-orm";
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

let courseCount = 0;

const firstRow = async <T>(rows: Promise<T[]>): Promise<T> => {
  const [row] = await rows;
  if (row === undefined) throw new Error("Nothing was inserted");
  return row;
};

const makeDraft = (...sectionGoals: string[][]) =>
  Effect.promise(async () => {
    courseCount += 1;
    const course = await firstRow(
      testDb
        .insert(courses)
        .values({ name: `course-${courseCount}` })
        .returning()
    );
    const version = await firstRow(
      testDb
        .insert(commits)
        .values({ repoId: course.id, name: "v1" })
        .returning()
    );
    const ids = new Map<string, string>();
    const sectionIds: string[] = [];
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
      for (const title of titles) {
        order += 1;
        const goal = await firstRow(
          testDb
            .insert(learningGoals)
            .values({
              commitId: version.id,
              lessonId: lesson.id,
              title,
              order,
              priority: 1,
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
    return { versionId: version.id, goal, sectionIds };
  });

const titlesOf = (entries: readonly { title: string }[]) =>
  entries.map((e) => e.title).sort();

describe("Learning Goal Dependencies", () => {
  it.effect("adds a dependency, seen from both ends", () =>
    Effect.gen(function* () {
      const { goal, sectionIds } = yield* makeDraft(["A", "B"]);
      const deps = yield* LearningGoalDependencyOperationsService;

      const added = yield* deps.addDependency(goal("B"), goal("A"));

      expect(added.id).toBe(goal("B"));
      expect(added.dependencies).toEqual([
        {
          id: goal("A"),
          title: "A",
          priority: 1,
          sectionId: sectionIds[0],
        },
      ]);
      expect(added.dependents).toEqual([]);
      const a = yield* deps.listDependencies(goal("A"));
      expect(titlesOf(a.dependents)).toEqual(["B"]);
      expect(a.dependencies).toEqual([]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "adding one that exists, or removing one that doesn't, changes nothing",
    () =>
      Effect.gen(function* () {
        const { goal } = yield* makeDraft(["A", "B"]);
        const deps = yield* LearningGoalDependencyOperationsService;

        yield* deps.addDependency(goal("B"), goal("A"));
        const again = yield* deps.addDependency(goal("B"), goal("A"));
        expect(titlesOf(again.dependencies)).toEqual(["A"]);

        const removed = yield* deps.removeDependency(goal("B"), goal("A"));
        expect(removed.dependencies).toEqual([]);
        const removedAgain = yield* deps.removeDependency(goal("B"), goal("A"));
        expect(removedAgain.dependencies).toEqual([]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("crosses Sections", () =>
    Effect.gen(function* () {
      const { goal } = yield* makeDraft(["A"], ["B"]);
      const deps = yield* LearningGoalDependencyOperationsService;

      const added = yield* deps.addDependency(goal("B"), goal("A"));

      expect(titlesOf(added.dependencies)).toEqual(["A"]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses a self-dependency", () =>
    Effect.gen(function* () {
      const { goal } = yield* makeDraft(["A"]);
      const deps = yield* LearningGoalDependencyOperationsService;

      const error = yield* deps
        .addDependency(goal("A"), goal("A"))
        .pipe(Effect.flip);

      expect(error._tag).toBe("LearningGoalSelfDependencyError");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses a dependency that would close a loop, naming it", () =>
    Effect.gen(function* () {
      const { goal } = yield* makeDraft(["A", "B", "C"]);
      const deps = yield* LearningGoalDependencyOperationsService;
      yield* deps.addDependency(goal("B"), goal("A"));
      yield* deps.addDependency(goal("C"), goal("B"));

      const error = yield* deps
        .addDependency(goal("A"), goal("C"))
        .pipe(Effect.flip);

      expect(error).toMatchObject({
        _tag: "LearningGoalDependencyLoopError",
        loop: [goal("C"), goal("A"), goal("B"), goal("C")],
      });
      const a = yield* deps.listDependencies(goal("A"));
      expect(a.dependencies).toEqual([]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses a two-goal loop", () =>
    Effect.gen(function* () {
      const { goal } = yield* makeDraft(["A", "B"]);
      const deps = yield* LearningGoalDependencyOperationsService;
      yield* deps.addDependency(goal("B"), goal("A"));

      const error = yield* deps
        .addDependency(goal("A"), goal("B"))
        .pipe(Effect.flip);

      expect(error).toMatchObject({
        _tag: "LearningGoalDependencyLoopError",
        loop: [goal("B"), goal("A"), goal("B")],
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses goals in different Drafts or Commits", () =>
    Effect.gen(function* () {
      const one = yield* makeDraft(["A"]);
      const other = yield* makeDraft(["B"]);
      const deps = yield* LearningGoalDependencyOperationsService;

      const error = yield* deps
        .addDependency(other.goal("B"), one.goal("A"))
        .pipe(Effect.flip);

      expect(error._tag).toBe("LearningGoalDependencyCrossVersionError");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses an archived goal", () =>
    Effect.gen(function* () {
      const { goal } = yield* makeDraft(["A", "B"]);
      const deps = yield* LearningGoalDependencyOperationsService;
      const goalOps = yield* LearningGoalOperationsService;
      yield* goalOps.deleteLearningGoal(goal("A"));

      const onArchived = yield* deps
        .addDependency(goal("B"), goal("A"))
        .pipe(Effect.flip);

      expect(onArchived).toMatchObject({
        _tag: "LearningGoalArchivedError",
        learningGoalId: goal("A"),
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("links a goal with no Lesson, which has no Section", () =>
    Effect.gen(function* () {
      const { goal } = yield* makeDraft(["A", "B"]);
      const deps = yield* LearningGoalDependencyOperationsService;
      const goalOps = yield* LearningGoalOperationsService;
      yield* goalOps.setLearningGoalLesson(goal("A"), null);

      const added = yield* deps.addDependency(goal("B"), goal("A"));

      expect(added.dependencies).toEqual([
        { id: goal("A"), title: "A", priority: 1, sectionId: null },
      ]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "refuses a write to a Commit's goals with the Draft guard's error",
    () =>
      Effect.gen(function* () {
        const { versionId, goal } = yield* makeDraft(["A", "B"]);
        const deps = yield* LearningGoalDependencyOperationsService;
        yield* deps.addDependency(goal("B"), goal("A"));
        yield* Effect.promise(() => makeCommit(versionId));

        const add = yield* deps
          .addDependency(goal("A"), goal("B"))
          .pipe(Effect.flip);
        const remove = yield* deps
          .removeDependency(goal("B"), goal("A"))
          .pipe(Effect.flip);

        expect(add._tag).toBe("NotDraftError");
        expect(remove._tag).toBe("NotDraftError");
        const b = yield* deps.listDependencies(goal("B"));
        expect(titlesOf(b.dependencies)).toEqual(["A"]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("names a missing goal as not found", () =>
    Effect.gen(function* () {
      const { goal } = yield* makeDraft(["A"]);
      const deps = yield* LearningGoalDependencyOperationsService;

      const add = yield* deps
        .addDependency(goal("A"), "gone")
        .pipe(Effect.flip);
      const list = yield* deps.listDependencies("gone").pipe(Effect.flip);

      expect(add._tag).toBe("NotFoundError");
      expect(list._tag).toBe("NotFoundError");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "an archived goal's dependencies are kept, but don't count until it's restored",
    () =>
      Effect.gen(function* () {
        const { goal } = yield* makeDraft(["A", "B", "C"]);
        const deps = yield* LearningGoalDependencyOperationsService;
        const goalOps = yield* LearningGoalOperationsService;
        yield* deps.addDependency(goal("B"), goal("A"));
        yield* deps.addDependency(goal("C"), goal("B"));

        yield* goalOps.deleteLearningGoal(goal("B"));

        expect((yield* deps.listDependencies(goal("A"))).dependents).toEqual(
          []
        );
        expect((yield* deps.listDependencies(goal("C"))).dependencies).toEqual(
          []
        );
        expect(yield* deps.listDependencies(goal("B"))).toEqual({
          id: goal("B"),
          dependencies: [],
          dependents: [],
        });
        yield* deps.addDependency(goal("A"), goal("C"));
        yield* deps.removeDependency(goal("A"), goal("C"));

        yield* goalOps.restoreLearningGoal({
          id: goal("B"),
          commitId: "unused",
          lessonId: null,
          title: "B",
          priority: 1,
        });

        const b = yield* deps.listDependencies(goal("B"));
        expect(titlesOf(b.dependencies)).toEqual(["A"]);
        expect(titlesOf(b.dependents)).toEqual(["C"]);
      }).pipe(Effect.provide(testLayer))
  );
});

describe("Swapping two Learning Goals", () => {
  it.effect(
    "relabels every dependency of or on either goal, flipping the one between them",
    () =>
      Effect.gen(function* () {
        const { goal } = yield* makeDraft(["A", "B", "X", "Y"]);
        const deps = yield* LearningGoalDependencyOperationsService;
        yield* deps.addDependency(goal("A"), goal("X"));
        yield* deps.addDependency(goal("B"), goal("A"));
        yield* deps.addDependency(goal("Y"), goal("B"));

        yield* deps.swapLearningGoals(goal("A"), goal("B"));

        const a = yield* deps.listDependencies(goal("A"));
        const b = yield* deps.listDependencies(goal("B"));
        expect(titlesOf(b.dependencies)).toEqual(["X"]);
        expect(titlesOf(b.dependents)).toEqual(["A"]);
        expect(titlesOf(a.dependencies)).toEqual(["B"]);
        expect(titlesOf(a.dependents)).toEqual(["Y"]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("puts each goal in the other's Lesson, in its place there", () =>
    Effect.gen(function* () {
      const { goal } = yield* makeDraft(["A", "C"], ["B"]);
      const deps = yield* LearningGoalDependencyOperationsService;
      const goalOps = yield* LearningGoalOperationsService;
      const before = {
        a: yield* goalOps.getLearningGoalById(goal("A")),
        b: yield* goalOps.getLearningGoalById(goal("B")),
      };

      yield* deps.swapLearningGoals(goal("A"), goal("B"));

      const a = yield* goalOps.getLearningGoalById(goal("A"));
      const b = yield* goalOps.getLearningGoalById(goal("B"));
      expect({ lessonId: a.lessonId, order: a.order }).toEqual({
        lessonId: before.b.lessonId,
        order: before.b.order,
      });
      expect({ lessonId: b.lessonId, order: b.order }).toEqual({
        lessonId: before.a.lessonId,
        order: before.a.order,
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses a Commit's goals, and an archived goal", () =>
    Effect.gen(function* () {
      const draft = yield* makeDraft(["A", "B", "C"]);
      const deps = yield* LearningGoalDependencyOperationsService;
      const goalOps = yield* LearningGoalOperationsService;
      yield* deps.addDependency(draft.goal("B"), draft.goal("A"));
      yield* goalOps.deleteLearningGoal(draft.goal("C"));

      const archived = yield* deps
        .swapLearningGoals(draft.goal("A"), draft.goal("C"))
        .pipe(Effect.flip);
      yield* Effect.promise(() => makeCommit(draft.versionId));
      const committed = yield* deps
        .swapLearningGoals(draft.goal("A"), draft.goal("B"))
        .pipe(Effect.flip);

      expect(archived._tag).toBe("LearningGoalArchivedError");
      expect(committed._tag).toBe("NotDraftError");
      const b = yield* deps.listDependencies(draft.goal("B"));
      expect(titlesOf(b.dependencies)).toEqual(["A"]);
    }).pipe(Effect.provide(testLayer))
  );
});

const makeCommit = async (versionId: string) => {
  await testDb
    .update(commits)
    .set({ commitState: "committed" })
    .where(eq(commits.id, versionId));
};
