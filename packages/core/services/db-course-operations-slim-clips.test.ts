import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { CourseOperationsService } from "./db-course-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";

let testDb: TestDb;
let testLayer: Layer.Layer<CourseOperationsService>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;

  const drizzleLayer = Layer.succeed(DrizzleService, testDb as any);
  testLayer = Layer.mergeAll(CourseOperationsService.Default).pipe(
    Layer.provide(drizzleLayer)
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

/**
 * A full course -> version -> section -> lesson -> video tree, the Video
 * holding one leftover Beat, plus one Learning Goal on the section.
 */
const makeCourse = async () => {
  const versionId = crypto.randomUUID();
  const lessonId = crypto.randomUUID();
  const [course] = await testDb
    .insert(schema.courses)
    .values({ name: "Course" })
    .returning();
  await testDb
    .insert(schema.courseVersions)
    .values({ id: versionId, repoId: course!.id, name: "v1" });
  const [section] = await testDb
    .insert(schema.sections)
    .values({ repoVersionId: versionId, order: 1, title: "Section" })
    .returning();
  await testDb.insert(schema.lessons).values({
    id: lessonId,
    sectionId: section!.id,
    order: 1,
    title: "Lesson",
  });
  const [goal] = await testDb
    .insert(schema.learningGoals)
    .values({
      repoVersionId: versionId,
      lessonId,
      order: 1,
      title: "Explain closures",
    })
    .returning();
  const [video] = await testDb
    .insert(schema.videos)
    .values({
      lessonId,
      title: "Video",
      originalFootagePath: "/footage/video",
    })
    .returning();
  const [beat] = await testDb
    .insert(schema.beats)
    .values({ videoId: video!.id, order: "a0" })
    .returning();

  return { course: course!, section: section!, goal: goal!, beat: beat! };
};

describe("getCourseWithSlimClipsById", () => {
  it.effect("a Video carries no Beats, even with one left in the table", () =>
    Effect.gen(function* () {
      const { course } = yield* Effect.promise(() => makeCourse());
      const svc = yield* CourseOperationsService;

      const result = yield* svc.getCourseWithSlimClipsById(course.id);

      expect(
        result.versions[0]!.sections[0]!.lessons[0]!.videos[0]!
      ).not.toHaveProperty("beats");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "lists a Section's Lessons' Learning Goals on the Section, and no Lesson-less goal",
    () =>
      Effect.gen(function* () {
        const { course, section, goal } = yield* Effect.promise(() =>
          makeCourse()
        );
        yield* Effect.promise(() =>
          testDb.insert(schema.learningGoals).values({
            repoVersionId: section.repoVersionId,
            order: 2,
            title: "No Lesson",
          })
        );
        const svc = yield* CourseOperationsService;

        const result = yield* svc.getCourseWithSlimClipsById(course.id);

        const [version] = result.versions;
        const [onlySection] = version?.sections ?? [];
        expect(onlySection?.learningGoals.map((g) => g.id)).toEqual([goal.id]);
      }).pipe(Effect.provide(testLayer))
  );
});
