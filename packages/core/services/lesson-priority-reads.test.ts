import { onFixtureBranch } from "../test-utils/fixture-branch.js";
import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { CourseOperationsService } from "./db-course-operations.server.js";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { LessonSectionOperationsService } from "./db-lesson-section-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";

let testDb: TestDb;
let testLayer: Layer.Layer<
  | CourseOperationsService
  | CommitOperationsService
  | LessonSectionOperationsService
>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = Layer.mergeAll(
    CourseOperationsService.Default,
    CommitOperationsService.Default,
    LessonSectionOperationsService.Default
  ).pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const first = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected a row");
  return row;
};

const makeCourse = async () => {
  const course = first(
    await testDb.insert(schema.courses).values({ name: "Course" }).returning()
  );
  const version = first(
    await testDb
      .insert(schema.commits)
      .values({ repoId: course.id, name: "v1" })
      .returning()
  );
  const section = first(
    await testDb
      .insert(schema.sections)
      .values({ commitId: version.id, order: 1, title: "Section" })
      .returning()
  );
  const withGoals = crypto.randomUUID();
  const noGoals = crypto.randomUUID();
  const archivedGoalOnly = crypto.randomUUID();
  await testDb.insert(schema.lessons).values([
    { id: withGoals, sectionId: section.id, order: 1, priority: 3 },
    { id: noGoals, sectionId: section.id, order: 2, priority: 3 },
    { id: archivedGoalOnly, sectionId: section.id, order: 3, priority: 3 },
  ]);
  await testDb.insert(schema.learningGoals).values([
    { commitId: version.id, lessonId: withGoals, order: 1, priority: 2 },
    { commitId: version.id, lessonId: withGoals, order: 2, priority: 1 },
    { commitId: version.id, lessonId: null, order: 3, priority: 1 },
    {
      commitId: version.id,
      lessonId: archivedGoalOnly,
      order: 4,
      priority: 1,
      archived: true,
    },
  ]);
  return {
    courseId: course.id,
    versionId: version.id,
    sectionId: section.id,
    names: new Map([
      [withGoals, "withGoals"],
      [noGoals, "noGoals"],
      [archivedGoalOnly, "archivedGoalOnly"],
    ]),
    withGoals,
    noGoals,
  };
};

const byName = (
  names: ReadonlyMap<string, string>,
  lessons: readonly {
    id: string;
    priority: number;
    priorityFromGoals: boolean;
  }[]
): Record<string, { priority: number; priorityFromGoals: boolean }> =>
  Object.fromEntries(
    lessons.map((l) => [
      names.get(l.id) ?? l.id,
      { priority: l.priority, priorityFromGoals: l.priorityFromGoals },
    ])
  );

const EXPECTED = {
  withGoals: { priority: 1, priorityFromGoals: true },
  noGoals: { priority: 3, priorityFromGoals: false },
  archivedGoalOnly: { priority: 3, priorityFromGoals: false },
};

describe("a Lesson read takes the priority of its most important live Learning Goal, or its own when it has none", () => {
  it.effect("getVersionWithSections, behind Publish and course readiness", () =>
    Effect.gen(function* () {
      const seeded = yield* Effect.promise(() => makeCourse());
      const svc = yield* CommitOperationsService;
      const version = yield* svc.getVersionWithSections(seeded.versionId);
      const lessons = first(version.sections).lessons;
      expect(byName(seeded.names, lessons)).toEqual(EXPECTED);
      expect(first(lessons)).not.toHaveProperty("learningGoals");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("getCourseWithSlimClipsById, behind the Course page", () =>
    Effect.gen(function* () {
      const seeded = yield* Effect.promise(() => makeCourse());
      const svc = yield* CourseOperationsService;
      const course = yield* onFixtureBranch(
        svc.getCourseWithSlimClipsById(seeded.courseId)
      );
      const lessons = first(first(course.versions).sections).lessons;
      expect(byName(seeded.names, lessons)).toEqual(EXPECTED);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("the Lesson reads behind the cvm CLI", () =>
    Effect.gen(function* () {
      const seeded = yield* Effect.promise(() => makeCourse());
      const svc = yield* LessonSectionOperationsService;
      const listed = yield* svc.getLessonsBySectionId(seeded.sectionId);
      expect(byName(seeded.names, listed)).toEqual(EXPECTED);
      const one = yield* svc.getLessonById(seeded.withGoals);
      expect(one).toMatchObject(EXPECTED.withGoals);
      const withHierarchy = yield* svc.getLessonWithHierarchyById(
        seeded.noGoals
      );
      expect(withHierarchy).toMatchObject(EXPECTED.noGoals);
      expect(withHierarchy).not.toHaveProperty("learningGoals");
    }).pipe(Effect.provide(testLayer))
  );
});
