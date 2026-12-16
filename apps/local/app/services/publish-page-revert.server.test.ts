import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { eq } from "drizzle-orm";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import * as schema from "@/db/schema";
import { DrizzleService } from "@/services/drizzle-service.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { revertFromPublishPage } from "./publish-page-revert.server";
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

const run = <A, E>(
  effect: Effect.Effect<A, E, CommitOperationsService | ActingUser>
) => Effect.runPromise(effect.pipe(Effect.provide(layer)));

const seedTwoCommits = async () => {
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
  const [section] = await testDb
    .insert(schema.sections)
    .values({ commitId: draft.id, title: "01-intro", order: 1 })
    .returning();
  if (!section) throw new Error("no section");
  const commit = (name: string) =>
    run(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.commitDraft({ courseId: course.id, name, description: "" })
      )
    ).then(({ commit }) => commit);
  const v1 = await commit("v1");
  await testDb
    .update(schema.sections)
    .set({ title: "01-renamed" })
    .where(eq(schema.sections.id, section.id));
  const v2 = await commit("v2");
  return { courseId: course.id, draftId: draft.id, section, v1, v2 };
};

const sectionTitle = async (id: string) =>
  (
    await testDb.query.sections.findFirst({
      where: (s, { eq }) => eq(s.id, id),
    })
  )?.title;

describe("the publish page's Revert", () => {
  it("reverts the head Commit and rewrites the Draft", async () => {
    const seed = await seedTwoCommits();

    const result = await run(
      revertFromPublishPage({
        courseId: seed.courseId,
        commitId: seed.v2.id,
        confirmed: true,
      })
    );

    expect(result).toMatchObject({ reverted: { name: 'Revert "v2"' } });
    expect(await sectionTitle(seed.section.id)).toBe("01-intro");
  });

  it("does nothing unconfirmed", async () => {
    const seed = await seedTwoCommits();

    const result = await run(
      revertFromPublishPage({
        courseId: seed.courseId,
        commitId: seed.v2.id,
        confirmed: false,
      })
    );

    expect(result).toHaveProperty("refused");
    expect(await sectionTitle(seed.section.id)).toBe("01-renamed");
  });

  it("says why when the page's head is stale, and writes nothing", async () => {
    const seed = await seedTwoCommits();

    const result = await run(
      revertFromPublishPage({
        courseId: seed.courseId,
        commitId: seed.v1.id,
        confirmed: true,
      })
    );

    expect("refused" in result && result.refused).toContain(
      "not the Main Branch's head Commit"
    );
    expect(await sectionTitle(seed.section.id)).toBe("01-renamed");
  });

  it("refuses while the Draft has uncommitted changes, keeping them", async () => {
    const seed = await seedTwoCommits();
    await testDb
      .update(schema.commits)
      .set({ hasChanges: true })
      .where(eq(schema.commits.id, seed.draftId));

    const result = await run(
      revertFromPublishPage({
        courseId: seed.courseId,
        commitId: seed.v2.id,
        confirmed: true,
      })
    );

    expect("refused" in result && result.refused).toContain(
      "uncommitted changes"
    );
    expect(await sectionTitle(seed.section.id)).toBe("01-renamed");
  });
});
