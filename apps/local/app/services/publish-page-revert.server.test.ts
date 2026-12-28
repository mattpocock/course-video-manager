import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { onFixtureBranch, landOnMain } from "@/test-utils/fixture-branch";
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
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { revertFromCommitList } from "./publish-page-revert.server";
import { mainHeadOf } from "./main-head.server";
import { ActingUser } from "@cvm/core/services/acting-user";

let testDb: TestDb;
let layer: Layer.Layer<CommitOperationsService | BranchOperationsService>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  layer = Layer.merge(
    CommitOperationsService.Default,
    BranchOperationsService.Default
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
    CommitOperationsService | BranchOperationsService | ActingUser
  >
) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(Layer.merge(layer, ActingUser.test)))
  );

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
        onFixtureBranch(
          svc.commitDraft({ courseId: course.id, name, description: "" })
        )
      )
    ).then(async ({ commit }) => {
      await landOnMain(testDb, course.id, commit.id);
      return commit;
    });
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

describe("the Commit list's Revert", () => {
  it("reverts the Commit on a revert Branch and opens its Change Request, leaving main's Draft alone", async () => {
    const seed = await seedTwoCommits();

    const result = await run(
      revertFromCommitList({ commitId: seed.v2.id, confirmed: true })
    );

    expect(result).toMatchObject({
      reverted: { branch: `revert-${seed.v2.id.slice(0, 8)}`, conflicts: 0 },
    });
    const [cr] = await testDb.select().from(schema.changeRequests);
    expect("reverted" in result && result.reverted.changeRequestId).toBe(
      cr?.id
    );
    expect(await sectionTitle(seed.section.id)).toBe("01-renamed");
  });

  it("does nothing unconfirmed", async () => {
    const seed = await seedTwoCommits();

    const result = await run(
      revertFromCommitList({ commitId: seed.v2.id, confirmed: false })
    );

    expect(result).toHaveProperty("refused");
    expect(await testDb.select().from(schema.branches)).toHaveLength(2);
  });

  it("says why the first Commit cannot be reverted, and writes nothing", async () => {
    const seed = await seedTwoCommits();

    const result = await run(
      revertFromCommitList({ commitId: seed.v1.id, confirmed: true })
    );

    expect("refused" in result && result.refused).toContain(
      "first Commit, so it has no parent"
    );
    expect(await testDb.select().from(schema.branches)).toHaveLength(2);
  });

  it("keeps main's head, so the list can tell main's Commits from the revert Branch's", async () => {
    const seed = await seedTwoCommits();

    await run(revertFromCommitList({ commitId: seed.v2.id, confirmed: true }));

    expect(await run(mainHeadOf(seed.courseId))).toBe(seed.v2.id);
  });
});
