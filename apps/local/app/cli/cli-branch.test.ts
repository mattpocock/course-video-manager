import { describe, it, expect, beforeAll, beforeEach } from "vitest";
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
import { landOnMain } from "@/test-utils/fixture-branch";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let s: IntegrationSeed;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  run = makeRun(buildWriteLayer(testDb));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedIntegration(testDb);
});

const idIn = (stdout: string): string => {
  const parsed: unknown = JSON.parse(stdout);
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("id" in parsed) ||
    typeof parsed.id !== "string"
  ) {
    throw new Error(`no id in ${stdout}`);
  }
  return parsed.id;
};

const commitDraft = async (name: string) => {
  const { stdout, exitCode, stderr } = await run([
    "course",
    "commit",
    "--message",
    name,
    s.courseAId,
  ]);
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
  return idIn(stdout);
};

describe("cvm branch list", () => {
  it("shows the Course's main Branch, ownerless and open, at its newest Commit", async () => {
    const { stdout, stderr, exitCode } = await run([
      "branch",
      "list",
      "--course",
      s.courseAId,
    ]);

    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    expect(ndjson(stdout)).toEqual([
      expect.objectContaining({
        courseId: s.courseAId,
        name: "main",
        owner: null,
        state: "open",
        head: { id: s.publishedCommitId, name: "v1.0.0" },
        mergeBase: null,
        closedAt: null,
      }),
      expect.objectContaining({ name: "draft", owner: "matt", state: "open" }),
    ]);
  });

  it("moves the committed Branch's head to a new Commit, leaving main's", async () => {
    const commitId = await commitDraft("v1.1.0");

    const { stdout } = await run(["branch", "list", "--course", s.courseAId]);

    expect(ndjson(stdout)).toMatchObject([
      { name: "main", head: { id: s.publishedCommitId, name: "v1.0.0" } },
      { name: "draft", head: { id: commitId, name: "v1.1.0" } },
    ]);
  });

  it("shows an empty main for a Course never Committed", async () => {
    const { stdout, exitCode } = await run([
      "branch",
      "list",
      "--course",
      s.courseBArchivedId,
    ]);

    expect(exitCode).toBe(0);
    expect(ndjson(stdout)).toMatchObject([{ name: "main", head: null }]);
  });

  it("needs --course (exit 3)", async () => {
    const { exitCode } = await run(["branch", "list"]);

    expect(exitCode).toBe(3);
  });
});

describe("cvm branch get", () => {
  it("prints one Branch by id, and reports a missing one (exit 2)", async () => {
    const listed = await run(["branch", "list", "--course", s.courseAId]);
    const branchId = idIn(listed.stdout.split("\n")[0] ?? "");

    const found = await run(["branch", "get", branchId]);
    expect(found.exitCode).toBe(0);
    expect(JSON.parse(found.stdout)).toMatchObject({
      id: branchId,
      name: "main",
      head: { id: s.publishedCommitId },
    });

    const missing = await run(["branch", "get", "no-such-branch"]);
    expect(missing.exitCode).toBe(2);
    expect(JSON.parse(missing.stderr.trim())).toMatchObject({
      _tag: "NotFoundError",
      entity: "branch",
      id: "no-such-branch",
    });
  });
});

describe("cvm commit parents", () => {
  it("prints a new Commit's parent, the head it was made on, and marks it the head once it lands on main", async () => {
    const commitId = await commitDraft("v1.1.0");
    await landOnMain(testDb, s.courseAId, commitId);

    const got = await run(["commit", "get", commitId]);
    expect(got.exitCode).toBe(0);
    expect(JSON.parse(got.stdout)).toMatchObject({
      id: commitId,
      parents: [s.publishedCommitId],
    });

    const listed = await run(["commit", "list", "--course", s.courseAId]);
    expect(ndjson(listed.stdout)).toMatchObject([
      { id: commitId, parents: [s.publishedCommitId], isHead: true },
      { id: s.publishedCommitId, parents: [], isHead: false },
    ]);
  });
});

describe("cvm branch rename", () => {
  it("renames an open Branch, keeping its id, and refuses main and a taken name (exit 3)", async () => {
    const created = await run([
      "branch",
      "create",
      "--course",
      s.courseAId,
      "rework",
    ]);
    const branchId = idIn(created.stdout);
    await run(["branch", "create", "--course", s.courseAId, "fix-typos"]);

    const renamed = await run([
      "branch",
      "rename",
      "--course",
      s.courseAId,
      "rework",
      "rework-v2",
    ]);
    expect(renamed.stderr).toBe("");
    expect(renamed.exitCode).toBe(0);
    expect(JSON.parse(renamed.stdout)).toMatchObject({
      id: branchId,
      name: "rework-v2",
      state: "open",
    });

    const taken = await run([
      "branch",
      "rename",
      "--course",
      s.courseAId,
      "rework-v2",
      "fix-typos",
    ]);
    expect(taken.exitCode).toBe(3);
    const main = await run([
      "branch",
      "rename",
      "--course",
      s.courseAId,
      "main",
      "trunk",
    ]);
    expect(main.exitCode).toBe(3);
  });
});
