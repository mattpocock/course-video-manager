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
      .insert(schema.courseVersions)
      .values({ repoId: course.id, name: "v1" })
      .returning()
  );
  const section = only(
    await testDb
      .insert(schema.sections)
      .values({ repoVersionId: version.id, title: "Section", order: 1 })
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
        .values({ repoVersionId: version.id, lessonId, title, order })
        .returning()
    ).id;
  return {
    chapterId: chapter.id,
    a: await goal("A", 1, lesson.id),
    b: await goal("B", 2, lesson.id),
    loose: await goal("Loose", 3, null),
  };
}

describe("setChapterLearningGoals", () => {
  it("replaces a Chapter's Learning Goals with the given set", async () => {
    const { chapterId, a, b } = await seed();
    await Effect.runPromise(ops().setChapterLearningGoals(chapterId, [a]));
    const ids = await Effect.runPromise(
      ops().setChapterLearningGoals(chapterId, [b])
    );
    expect(ids).toEqual([b]);
  });

  it("changes nothing when one of the goals is refused", async () => {
    const { chapterId, a, b, loose } = await seed();
    await Effect.runPromise(ops().setChapterLearningGoals(chapterId, [a]));
    const refused = await Effect.runPromise(
      Effect.either(ops().setChapterLearningGoals(chapterId, [b, loose]))
    );
    expect(refused._tag).toBe("Left");
    expect(
      await Effect.runPromise(ops().listChapterLearningGoalIds([chapterId]))
    ).toEqual({ [chapterId]: [a] });
  });
});
