import { describe, it, expect, beforeAll } from "vitest";
import * as schema from "@/db/schema";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import {
  buildWriteLayer,
  makeRun,
  ndjson,
  type RunResult,
} from "./cli-write-test-harness";
import {
  seedIntegration,
  type IntegrationSeed,
} from "./cli-integration-test-harness";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let s: IntegrationSeed;

const FIRST = "5eed123a-1111-4000-8000-000000000001";
const SECOND = "5eed123a-2222-4000-8000-000000000002";
const LONE = "face0ffa-3333-4000-8000-000000000003";

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  run = makeRun(buildWriteLayer(testDb));
  await truncateAllTables(testDb);
  s = await seedIntegration(testDb);
  const [course] = await testDb
    .insert(schema.courses)
    .values({ name: "Gamma", slug: "gamma" })
    .returning();
  if (course === undefined) throw new Error("no course");
  await testDb.insert(schema.commits).values(
    [FIRST, SECOND, LONE].map((id) => ({
      id,
      repoId: course.id,
      name: "v1",
      message: "v1",
      commitState: "committed" as const,
    }))
  );
});

describe("a Commit's short id", () => {
  it("is printed by commit list and commit get as shortId, the id's first 7 characters", async () => {
    const listed = await run(["commit", "list", "--course", s.courseAId]);
    const [only] = ndjson(listed.stdout);
    expect(only).toMatchObject({ id: s.publishedCommitId });
    expect(Reflect.get(Object(only), "shortId")).toHaveLength(7);

    const got = await run(["commit", "get", LONE]);
    expect(JSON.parse(got.stdout)).toMatchObject({
      id: LONE,
      shortId: "face0ff",
    });
  });

  it("finds a Commit with commit get", async () => {
    const { stdout, exitCode } = await run(["commit", "get", "face0ff"]);

    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ id: LONE, shortId: "face0ff" });
  });

  it("pins a tree with --commit", async () => {
    const full = await run([
      "course",
      "tree",
      "--commit",
      s.publishedCommitId,
      s.courseAId,
    ]);
    const short = await run([
      "course",
      "tree",
      "--commit",
      s.publishedCommitId.slice(0, 7),
      s.courseAId,
    ]);

    expect(short.exitCode).toBe(0);
    expect(short.stdout).toBe(full.stdout);
  });

  it("refuses a prefix more than one Commit starts with (exit 3)", async () => {
    for (const argv of [
      ["commit", "get", "5eed123"],
      ["course", "tree", "--commit", "5eed123", s.courseAId],
    ]) {
      const { stdout, stderr, exitCode } = await run(argv);

      expect(exitCode).toBe(3);
      expect(stdout).toBe("");
      expect(JSON.parse(stderr.trim())).toMatchObject({
        _tag: "AmbiguousCommitIdError",
        message:
          "more than one Commit starts with 5eed123; use more characters",
      });
    }
  });

  it("takes a longer prefix where the short id is ambiguous", async () => {
    const { stdout, exitCode } = await run(["commit", "get", "5eed123a-2"]);

    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ id: SECOND });
  });

  it("is not found for a prefix no Commit starts with (exit 2)", async () => {
    const { exitCode, stderr } = await run(["commit", "get", "0000000"]);

    expect(exitCode).toBe(2);
    expect(JSON.parse(stderr.trim())).toMatchObject({ _tag: "NotFoundError" });
  });
});
