import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { Effect } from "effect";
import { createChapterLearningGoalOperationsUnwrapped } from "./db-chapter-learning-goal-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";
import { ActingUser } from "./acting-user.js";

const runAsTestUser = <A, E>(effect: Effect.Effect<A, E, ActingUser>) =>
  Effect.runPromise(Effect.provide(effect, ActingUser.test));

let testDb: TestDb;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const ops = () =>
  createChapterLearningGoalOperationsUnwrapped(DrizzleService.make(testDb));

const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected a row");
  return row;
};

async function seed() {
  const course = only(
    await testDb.insert(schema.courses).values({ name: "Course" }).returning()
  );
  const version = only(
    await testDb
      .insert(schema.commits)
      .values({ repoId: course.id, name: "v1" })
      .returning()
  );
  const section = only(
    await testDb
      .insert(schema.sections)
      .values({ commitId: version.id, title: "Section", order: 1 })
      .returning()
  );
  const lesson = only(
    await testDb
      .insert(schema.lessons)
      .values({ sectionId: section.id, title: "Lesson", order: 1 })
      .returning()
  );
  const video = only(
    await testDb
      .insert(schema.videos)
      .values({
        lessonId: lesson.id,
        title: "video.mp4",
        originalFootagePath: "/footage/video.mp4",
      })
      .returning()
  );
  const chapter = only(
    await testDb
      .insert(schema.chapters)
      .values({ videoId: video.id, name: "Intro", order: "a0" })
      .returning()
  );
  const goal = async (title: string, order: number, lessonId: string | null) =>
    only(
      await testDb
        .insert(schema.learningGoals)
        .values({ commitId: version.id, lessonId, title, order })
        .returning()
    ).id;
  const otherLesson = only(
    await testDb
      .insert(schema.lessons)
      .values({ sectionId: section.id, title: "Other Lesson", order: 2 })
      .returning()
  );
  const otherCourse = only(
    await testDb.insert(schema.courses).values({ name: "Other" }).returning()
  );
  const otherVersion = only(
    await testDb
      .insert(schema.commits)
      .values({ repoId: otherCourse.id, name: "v1" })
      .returning()
  );
  const foreign = only(
    await testDb
      .insert(schema.learningGoals)
      .values({ commitId: otherVersion.id, title: "Foreign", order: 1 })
      .returning()
  ).id;
  return {
    chapterId: chapter.id,
    foreign,
    elsewhere: await goal("Elsewhere", 4, otherLesson.id),
    a: await goal("A", 1, lesson.id),
    b: await goal("B", 2, lesson.id),
    loose: await goal("Loose", 3, null),
  };
}

describe("setChapterLearningGoals", () => {
  it("replaces a Chapter's Learning Goals with the given set", async () => {
    const { chapterId, a, b } = await seed();
    await runAsTestUser(ops().setChapterLearningGoals(chapterId, [a]));
    const ids = await runAsTestUser(
      ops().setChapterLearningGoals(chapterId, [b])
    );
    expect(ids).toEqual([b]);
  });

  it("accepts any goal of the Course: one in no Lesson, or in another Lesson", async () => {
    const { chapterId, loose, elsewhere } = await seed();
    const ids = await runAsTestUser(
      ops().setChapterLearningGoals(chapterId, [loose, elsewhere])
    );
    expect(new Set(ids)).toEqual(new Set([loose, elsewhere]));
  });

  it("changes nothing when one of the goals is refused", async () => {
    const { chapterId, a, b, foreign } = await seed();
    await runAsTestUser(ops().setChapterLearningGoals(chapterId, [a]));
    const refused = await runAsTestUser(
      Effect.either(ops().setChapterLearningGoals(chapterId, [b, foreign]))
    );
    expect(refused._tag).toBe("Left");
    if (refused._tag === "Left") {
      expect(refused.left._tag).toBe("ChapterLearningGoalCrossCourseError");
    }
    expect(
      await Effect.runPromise(ops().listChapterLearningGoalIds([chapterId]))
    ).toEqual({ [chapterId]: [a] });
  });
});
