import { describe, it, expect, beforeEach, beforeAll } from "vitest";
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

const commitIdIn = (stdout: string): string => {
  const parsed: unknown = JSON.parse(stdout);
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("id" in parsed) ||
    typeof parsed.id !== "string"
  ) {
    throw new Error(`no Commit id in ${stdout}`);
  }
  return parsed.id;
};

const sectionIdsOf = async (versionId: string) =>
  (
    await testDb.query.sections.findMany({
      where: (section, { eq }) => eq(section.commitId, versionId),
      columns: { id: true, rev: true },
    })
  )
    .map((section) => `${section.id}@${section.rev}`)
    .sort();

describe("cvm course commit", () => {
  it("records a Commit with a message, leaving the Draft's ids where they were", async () => {
    const before = await sectionIdsOf(s.draftId);

    const { stdout, stderr, exitCode } = await run([
      "course",
      "commit",
      "--message",
      "v1.1.0\n\nsecond cut",
      s.courseAId,
    ]);

    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    const commitId = commitIdIn(stdout);
    const printed: unknown = JSON.parse(stdout);
    expect(printed).toMatchObject({
      courseId: s.courseAId,
      message: "v1.1.0\n\nsecond cut",
      publishStatus: "none",
    });
    expect(printed).not.toHaveProperty("name");
    expect(printed).not.toHaveProperty("description");
    expect(commitId).not.toBe(s.draftId);
    expect(await sectionIdsOf(s.draftId)).toEqual(before);

    const listed = await run(["commit", "list", "--course", s.courseAId]);
    expect(ndjson(listed.stdout)[0]).toMatchObject({
      id: commitId,
      isHead: false,
    });
  });

  it("records the Acting User as the Commit's User, which commit get and list show", async () => {
    const { stdout, exitCode } = await run([
      "course",
      "commit",
      "--message",
      "v1.1.0",
      s.courseAId,
    ]);

    expect(exitCode).toBe(0);
    const madeBy = { madeBy: "matt/legacy", madeByBackfilled: false };
    expect(JSON.parse(stdout)).toMatchObject(madeBy);
    const got = await run(["commit", "get", commitIdIn(stdout)]);
    expect(JSON.parse(got.stdout)).toMatchObject(madeBy);
    const listed = await run(["commit", "list", "--course", s.courseAId]);
    expect(ndjson(listed.stdout)[0]).toMatchObject(madeBy);
  });

  it("records a Commit whose first line another Commit already has (exit 0)", async () => {
    const { stdout, exitCode } = await run([
      "course",
      "commit",
      "--message",
      "v1.0.0",
      s.courseAId,
    ]);

    expect(exitCode).toBe(0);
    const listed = await run(["commit", "list", "--course", s.courseAId]);
    const firstLines = ndjson(listed.stdout).map(
      (c) => String(Reflect.get(Object(c), "message")).split("\n")[0]
    );
    expect(firstLines.filter((line) => line === "v1.0.0")).toHaveLength(2);
    expect(commitIdIn(stdout)).not.toBe("");
  });

  it.each([
    [["--name", "v2"], "--message"],
    [["--message", "v2", "--description", "d"], "--message"],
  ])(
    "refuses the retired --name and --description, pointing at --message (exit 3): %j",
    async (args, hint) => {
      const { exitCode, stderr } = await run([
        "course",
        "commit",
        ...args,
        s.courseAId,
      ]);

      expect(exitCode).toBe(3);
      expect(JSON.parse(stderr.trim())).toMatchObject({ _tag: "ParseError" });
      expect(stderr).toContain(hint);
    }
  );

  it.each([[[]], [["--message", "  \n "]]])(
    "needs a non-empty --message (exit 3): %j",
    async (nameArgs) => {
      const { exitCode, stderr } = await run([
        "course",
        "commit",
        ...nameArgs,
        s.courseAId,
      ]);

      expect(exitCode).toBe(3);
      expect(JSON.parse(stderr.trim())).toMatchObject({ _tag: "ParseError" });
    }
  );

  it("refuses a Course that does not exist, which has no such Branch (exit 3)", async () => {
    const { exitCode, stderr } = await run([
      "course",
      "commit",
      "--message",
      "v9",
      "00000000-0000-0000-0000-000000000000",
    ]);

    expect(exitCode).toBe(3);
    expect(JSON.parse(stderr.trim())).toMatchObject({
      _tag: "BranchRefusedError",
      reason: "unknown",
      openBranches: [],
    });
  });

  it("sends a write naming a Commit's Section to the Draft's Section of its Lineage", async () => {
    const committed = await run([
      "course",
      "commit",
      "--message",
      "v1.1.0",
      s.courseAId,
    ]);
    const commitId = commitIdIn(committed.stdout);
    const draftRow = await testDb.query.sections.findFirst({
      where: (section, { eq }) => eq(section.id, s.draftSectionId),
    });
    const commitRow = await testDb.query.sections.findFirst({
      where: (section, { and, eq }) =>
        and(
          eq(section.commitId, commitId),
          eq(section.lineageId, draftRow?.lineageId ?? "")
        ),
    });
    const commitSectionId = commitRow?.id ?? "";
    expect(commitSectionId).not.toBe("");

    const { stderr, exitCode } = await run([
      "section",
      "rename",
      "--title",
      "Renamed",
      commitSectionId,
    ]);

    expect(exitCode).toBe(0);
    expect(stderr).toContain(commitSectionId);
    expect(stderr).toContain(s.draftSectionId);
    const draftSection = await testDb.query.sections.findFirst({
      where: (section, { eq }) => eq(section.id, s.draftSectionId),
    });
    const commitSection = await testDb.query.sections.findFirst({
      where: (section, { eq }) => eq(section.id, commitSectionId),
    });
    expect(draftSection?.title).toBe("Renamed");
    expect(commitSection?.title).not.toBe("Renamed");
  });
});
