import { onFixtureBranch } from "../test-utils/fixture-branch.js";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { ActingUser } from "./acting-user.js";
import { eq } from "drizzle-orm";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { CourseOperationsService } from "./db-course-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";

let testDb: TestDb;
let testLayer: Layer.Layer<CommitOperationsService | CourseOperationsService>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = Layer.mergeAll(
    CommitOperationsService.Default,
    CourseOperationsService.Default
  ).pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    CommitOperationsService | CourseOperationsService | ActingUser
  >
) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

const insertOne = async <T>(rows: Promise<T[]>): Promise<T> => {
  const [row] = await rows;
  if (row === undefined) throw new Error("Nothing was inserted");
  return row;
};

async function seedDraft() {
  const course = await insertOne(
    testDb.insert(schema.courses).values({ name: "Course" }).returning()
  );
  const draft = await insertOne(
    testDb
      .insert(schema.commits)
      .values({ repoId: course.id, name: "v1" })
      .returning()
  );
  const section = (title: string, order: number) =>
    insertOne(
      testDb
        .insert(schema.sections)
        .values({ commitId: draft.id, title, order })
        .returning()
    );
  const a = await section("A", 1);
  const b = await section("B", 2);
  await insertOne(
    testDb
      .insert(schema.lessons)
      .values({ sectionId: a.id, title: "Lesson A", order: 1 })
      .returning()
  );
  const lessonB = await insertOne(
    testDb
      .insert(schema.lessons)
      .values({ sectionId: b.id, title: "Lesson B", order: 1 })
      .returning()
  );
  await testDb.insert(schema.learningGoals).values([
    {
      commitId: draft.id,
      lessonId: lessonB.id,
      title: "In a Lesson",
      order: 1,
    },
    { commitId: draft.id, title: "No Lesson", order: 2 },
    { sectionId: a.id, title: "Before 0060", order: 3 },
  ]);
  return { course, draft };
}

async function goalsOwnedBy(versionId: string) {
  const goals = await testDb.query.learningGoals.findMany({
    where: eq(schema.learningGoals.commitId, versionId),
    with: {
      lesson: { with: { section: { columns: { commitId: true } } } },
    },
  });
  return Object.fromEntries(
    goals.map((goal) => [
      goal.title,
      goal.lesson
        ? {
            lesson: goal.lesson.title,
            lessonInSameVersion: goal.lesson.section.commitId === versionId,
          }
        : { lesson: null },
    ])
  );
}

const EXPECTED = {
  "In a Lesson": { lesson: "Lesson B", lessonInSameVersion: true },
  "No Lesson": { lesson: null },
  "Before 0060": { lesson: null },
};

describe("A Learning Goal's owner and Lesson on the copy paths", () => {
  it("a Commit owns each copied goal, with its Lesson remapped into the Commit", async () => {
    const { course, draft } = await seedDraft();

    const { commit } = await run(
      Effect.gen(function* () {
        const commits = yield* CommitOperationsService;
        return yield* onFixtureBranch(
          commits.commitDraft({
            courseId: course.id,
            name: "v1",
            description: "",
          })
        );
      })
    );

    expect(await goalsOwnedBy(commit.id)).toEqual(EXPECTED);
    expect(await goalsOwnedBy(draft.id)).toEqual(EXPECTED);
  });

  it("a Duplicate Course owns each copied goal, with its Lesson remapped into the copy", async () => {
    const { course } = await seedDraft();

    const { version } = await run(
      Effect.gen(function* () {
        const courses = yield* CourseOperationsService;
        return yield* onFixtureBranch(
          courses.duplicateCourse({
            sourceCourseId: course.id,
            name: "Copy",
          })
        );
      })
    );

    expect(await goalsOwnedBy(version.id)).toEqual(EXPECTED);
  });
});
