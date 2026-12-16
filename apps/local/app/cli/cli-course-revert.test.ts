import { describe, it, expect, beforeEach, beforeAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { generateApiToken } from "@cvm/core/lib/api-token.server";
import { nowMs, toDate } from "@/packages/clock";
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

const commit = async (name: string) =>
  idIn((await run(["course", "commit", "--name", name, s.courseAId])).stdout);

const renameDraftSection = (title: string) =>
  testDb
    .update(schema.sections)
    .set({ title })
    .where(eq(schema.sections.id, s.draftSectionId));

const draftSection = () =>
  testDb.query.sections.findFirst({
    where: (section, { eq }) => eq(section.id, s.draftSectionId),
  });

const commitIds = async () =>
  ndjson((await run(["commit", "list", "--course", s.courseAId])).stdout).map(
    (row) => idIn(JSON.stringify(row))
  );

async function twoCommitsApart() {
  const before = await commit("v1.1.0");
  await renameDraftSection("01-renamed");
  const head = await commit("v1.2.0");
  return { before, head };
}

describe("cvm course revert", () => {
  it("reverts the head Commit and rewrites the Draft to match, keeping its ids", async () => {
    const { head } = await twoCommitsApart();

    const { stdout, stderr, exitCode } = await run([
      "course",
      "revert",
      "--yes",
      "--commit",
      head,
      s.courseAId,
    ]);

    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({
      courseId: s.courseAId,
      name: 'Revert "v1.2.0"',
      publishStatus: "none",
      revertedCommitId: head,
    });
    expect((await commitIds())[0]).toBe(idIn(stdout));
    expect((await draftSection())?.title).toBe("01-intro");
  });

  it("records the User who reverted as the Revert's User", async () => {
    const { head } = await twoCommitsApart();
    await testDb.insert(schema.users).values([
      { id: "user_ada", name: "ada", displayName: "Ada", kind: "person" },
      {
        id: "user_ada_robot",
        name: "ada/robot",
        displayName: "Ada's robot",
        kind: "agent",
        ownerId: "user_ada",
      },
    ]);
    await testDb.insert(schema.courseMembers).values({
      courseId: s.courseAId,
      userId: "user_ada",
      canMerge: true,
      grantedById: "user_matt",
    });
    const token = generateApiToken();
    await testDb.insert(schema.apiTokens).values({
      id: token.id,
      tokenHash: token.tokenHash,
      name: "ada's box",
      ownerId: "user_ada_robot",
      expiresAt: toDate(nowMs() + 60 * 60 * 1000),
    });
    try {
      const asAda = makeRun(buildWriteLayer(testDb, { token: token.secret }));

      const { stdout, exitCode } = await asAda([
        "course",
        "revert",
        "--yes",
        "--commit",
        head,
        s.courseAId,
      ]);

      expect(exitCode).toBe(0);
      const madeBy = { madeBy: "ada/robot", madeByBackfilled: false };
      expect(JSON.parse(stdout)).toMatchObject(madeBy);
      const got = await run(["commit", "get", idIn(stdout)]);
      expect(JSON.parse(got.stdout)).toMatchObject(madeBy);
      const reverted = await run(["commit", "get", head]);
      expect(JSON.parse(reverted.stdout)).toMatchObject({
        madeBy: "matt/legacy",
      });
    } finally {
      await truncateAllTables(testDb);
      await testDb
        .delete(schema.users)
        .where(inArray(schema.users.id, ["user_ada_robot"]));
      await testDb
        .delete(schema.users)
        .where(inArray(schema.users.id, ["user_ada"]));
    }
  });

  it("writes nothing without --yes (exit 3)", async () => {
    await twoCommitsApart();
    const before = await commitIds();

    const { stdout, stderr, exitCode } = await run([
      "course",
      "revert",
      s.courseAId,
    ]);

    expect(exitCode).toBe(3);
    expect(stdout).toBe("");
    expect(JSON.parse(stderr.trim())).toMatchObject({ _tag: "ParseError" });
    expect(await commitIds()).toEqual(before);
    expect((await draftSection())?.title).toBe("01-renamed");
  });

  it.each([
    ["a Commit that is not the head", "not-head"],
    ["a Draft with uncommitted changes", "uncommitted-changes"],
  ])("refuses %s (exit 3)", async (_case, reason) => {
    const { before } = await twoCommitsApart();
    if (reason === "uncommitted-changes") {
      await testDb
        .update(schema.commits)
        .set({ hasChanges: true })
        .where(eq(schema.commits.id, s.draftId));
    }
    const commitArgs = reason === "not-head" ? ["--commit", before] : [];

    const { stdout, stderr, exitCode } = await run([
      "course",
      "revert",
      "--yes",
      ...commitArgs,
      s.courseAId,
    ]);

    expect(exitCode).toBe(3);
    expect(stdout).toBe("");
    expect(JSON.parse(stderr.trim())).toMatchObject({
      _tag: "RevertRefusedError",
      reason,
    });
    expect((await draftSection())?.title).toBe("01-renamed");
  });

  it("refuses the Course's first Commit (exit 3)", async () => {
    const { exitCode, stderr } = await run([
      "course",
      "revert",
      "--yes",
      s.courseAId,
    ]);

    expect(exitCode).toBe(3);
    expect(JSON.parse(stderr.trim())).toMatchObject({
      _tag: "RevertRefusedError",
      reason: "first-commit",
    });
  });
});
