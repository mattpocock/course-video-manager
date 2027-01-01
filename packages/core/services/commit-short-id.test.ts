import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";
import { shortCommitId } from "./commit-short-id.js";

let testDb: TestDb;
let testLayer: Layer.Layer<CommitOperationsService>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = CommitOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const run = <A, E>(eff: Effect.Effect<A, E, CommitOperationsService>) =>
  Effect.runPromise(eff.pipe(Effect.provide(testLayer)));

const fail = <A, E>(eff: Effect.Effect<A, E, CommitOperationsService>) =>
  Effect.runPromise(eff.pipe(Effect.flip, Effect.provide(testLayer)));

const resolve = (ref: string) =>
  Effect.flatMap(CommitOperationsService, (svc) => svc.resolveCommitRef(ref));

const seed = async () => {
  const [course] = await testDb
    .insert(schema.courses)
    .values({ name: "Course" })
    .returning();
  if (course === undefined) throw new Error("no course");
  const row = (id: string, commitState: schema.DraftOrCommitState) => ({
    id,
    repoId: course.id,
    name: "v1",
    commitState,
  });
  await testDb
    .insert(schema.commits)
    .values([
      row("abc1234f-1111-4000-8000-000000000001", "committed"),
      row("abc1234f-2222-4000-8000-000000000002", "published"),
      row("def5678a-0000-4000-8000-000000000003", "committed"),
      row("9990000a-0000-4000-8000-000000000004", "draft"),
    ]);
};

describe("shortCommitId", () => {
  it("is the first 7 characters of the id, as git shows a short SHA", () => {
    expect(shortCommitId("def5678a-0000-4000-8000-000000000003")).toBe(
      "def5678"
    );
  });
});

describe("resolveCommitRef", () => {
  it("resolves a Commit's short id to its full id", async () => {
    await seed();
    expect(await run(resolve("def5678"))).toBe(
      "def5678a-0000-4000-8000-000000000003"
    );
  });

  it("resolves any longer unique prefix, and the full id itself", async () => {
    await seed();
    expect(await run(resolve("abc1234f-2222-4000-8000-000000000002"))).toBe(
      "abc1234f-2222-4000-8000-000000000002"
    );
    expect(await run(resolve("abc1234f-1"))).toBe(
      "abc1234f-1111-4000-8000-000000000001"
    );
  });

  it("refuses a prefix more than one Commit starts with", async () => {
    await seed();
    const error = await fail(resolve("abc1234"));
    expect(error).toMatchObject({
      _tag: "AmbiguousCommitIdError",
      prefix: "abc1234",
      commitIds: [
        "abc1234f-1111-4000-8000-000000000001",
        "abc1234f-2222-4000-8000-000000000002",
      ],
    });
    expect(error.message).toBe(
      "more than one Commit starts with abc1234; use more characters"
    );
  });

  it("does not match a Draft by prefix, though its full id still resolves", async () => {
    await seed();
    expect(await fail(resolve("9990000"))).toMatchObject({
      _tag: "NotFoundError",
    });
    expect(await run(resolve("9990000a-0000-4000-8000-000000000004"))).toBe(
      "9990000a-0000-4000-8000-000000000004"
    );
  });

  it("is not found for an unknown id, a prefix under 4 characters, or LIKE wildcards", async () => {
    await seed();
    for (const ref of ["0123456", "def", "%", "abc_234", ""]) {
      expect(await fail(resolve(ref))).toMatchObject({ _tag: "NotFoundError" });
    }
  });
});
