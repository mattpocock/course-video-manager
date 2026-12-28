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

const ALL_DRAFT_DEPENDENCIES = [
  "A2 -> A1",
  "Archived goal -> A1",
  "B1 -> A2",
  "B1 -> Archived goal",
];

const LIVE_DEPENDENCIES = ["A2 -> A1", "B1 -> A2"];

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
  const lesson = await insertOne(
    testDb
      .insert(schema.lessons)
      .values({
        sectionId: (
          await insertOne(
            testDb
              .insert(schema.sections)
              .values({ commitId: draft.id, title: "A", order: 1 })
              .returning()
          )
        ).id,
        title: "Lesson",
        order: 1,
      })
      .returning()
  );
  let order = 0;
  const goal = async (
    title: string,
    { archived = false, inLesson = false } = {}
  ) => {
    order += 1;
    const row = await insertOne(
      testDb
        .insert(schema.learningGoals)
        .values({
          commitId: draft.id,
          lessonId: inLesson ? lesson.id : null,
          title,
          order,
          archived,
        })
        .returning()
    );
    return row.id;
  };
  const a1 = await goal("A1", { inLesson: true });
  const a2 = await goal("A2");
  const archived = await goal("Archived goal", { archived: true });
  const b1 = await goal("B1", { inLesson: true });
  await testDb.insert(schema.learningGoalDependencies).values([
    { dependentId: a2, prerequisiteId: a1 },
    { dependentId: b1, prerequisiteId: a2 },
    { dependentId: archived, prerequisiteId: a1 },
    { dependentId: b1, prerequisiteId: archived },
  ]);
  return { course, draft };
}

async function dependenciesIn(versionId: string) {
  const goals = await testDb
    .select({ id: schema.learningGoals.id, title: schema.learningGoals.title })
    .from(schema.learningGoals)
    .where(eq(schema.learningGoals.commitId, versionId));
  const titles = new Map(goals.map((g) => [g.id, g.title]));
  const rows = await testDb.select().from(schema.learningGoalDependencies);
  return rows
    .filter((r) => titles.has(r.dependentId) || titles.has(r.prerequisiteId))
    .map(
      (r) =>
        `${titles.get(r.dependentId) ?? "ANOTHER VERSION"} -> ${titles.get(r.prerequisiteId) ?? "ANOTHER VERSION"}`
    )
    .sort();
}

describe("Learning Goal Dependencies on the copy paths", () => {
  it("a Commit carries the live dependencies, remapped, and leaves the Draft's rows alone", async () => {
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

    expect(await dependenciesIn(commit.id)).toEqual(LIVE_DEPENDENCIES);
    expect(await dependenciesIn(draft.id)).toEqual(ALL_DRAFT_DEPENDENCIES);
  });

  it("a Duplicate Course carries the live dependencies, remapped, and leaves the source's rows alone", async () => {
    const { course, draft } = await seedDraft();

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

    expect(await dependenciesIn(version.id)).toEqual(LIVE_DEPENDENCIES);
    expect(await dependenciesIn(draft.id)).toEqual(ALL_DRAFT_DEPENDENCIES);
  });
});
