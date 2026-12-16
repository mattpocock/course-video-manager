import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import * as schema from "@/db/schema";
import { DrizzleService } from "@/services/drizzle-service.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { commitFromPublishPage } from "./publish-page-commit.server";
import { ActingUser } from "@cvm/core/services/acting-user";

let testDb: TestDb;
let layer: Layer.Layer<CommitOperationsService | ActingUser>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  layer = Layer.merge(
    CommitOperationsService.Default.pipe(
      Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
    ),
    ActingUser.test
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const seedCourse = async () => {
  const [course] = await testDb
    .insert(schema.courses)
    .values({ name: "Course" })
    .returning();
  if (!course) throw new Error("no course");
  const [draft] = await testDb
    .insert(schema.commits)
    .values({ repoId: course.id, name: "" })
    .returning();
  if (!draft) throw new Error("no draft");
  return { courseId: course.id, draftId: draft.id };
};

const commit = (input: Parameters<typeof commitFromPublishPage>[0]) =>
  Effect.runPromise(commitFromPublishPage(input).pipe(Effect.provide(layer)));

describe("the publish page's Commit", () => {
  it("records a named Commit of the Draft", async () => {
    const { courseId, draftId } = await seedCourse();

    const result = await commit({
      courseId,
      name: " before the reorder ",
      description: "safe point",
    });

    expect(result).toMatchObject({ committed: { name: "before the reorder" } });
    const rows = await testDb.query.commits.findMany({
      where: (v, { eq }) => eq(v.repoId, courseId),
    });
    expect(rows.map((r) => [r.id === draftId, r.commitState]).sort()).toEqual([
      [false, "committed"],
      [true, "draft"],
    ]);
    expect(rows.find((r) => r.id !== draftId)).toMatchObject({
      name: "before the reorder",
      description: "safe point",
    });
  });

  it("says why when the name is taken, and Commits nothing", async () => {
    const { courseId } = await seedCourse();
    await commit({ courseId, name: "v1", description: "" });

    const result = await commit({ courseId, name: "v1", description: "" });

    expect("refused" in result && result.refused).toContain(
      '"v1" is already used'
    );
    const rows = await testDb.query.commits.findMany({
      where: (v, { eq }) => eq(v.repoId, courseId),
    });
    expect(rows).toHaveLength(2);
  });

  it("refuses a blank name", async () => {
    const { courseId } = await seedCourse();

    expect(await commit({ courseId, name: "  ", description: "" })).toEqual({
      refused: "A Commit needs a name.",
    });
  });
});
