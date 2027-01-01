import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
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
  one,
  seedWrite,
  commitToMain,
  stderrError,
  type RunResult,
  type WriteSeed,
} from "./cli-write-test-harness";

let testDb: TestDb;
let s: WriteSeed;
let asMatt: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let asRobot: (argv: ReadonlyArray<string>) => Promise<RunResult>;

const mintTokenFor = async (ownerId: string) => {
  const token = generateApiToken();
  await testDb.insert(schema.apiTokens).values({
    id: token.id,
    tokenHash: token.tokenHash,
    name: `token for ${ownerId}`,
    expiresAt: toDate(nowMs() + 60 * 60 * 1000),
    ownerId,
  });
  return token.secret;
};

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  await testDb.delete(schema.users).where(eq(schema.users.name, "ada/robot"));
  await testDb.delete(schema.users).where(eq(schema.users.name, "ada"));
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
  s = await seedWrite(testDb);
  asMatt = makeRun(
    buildWriteLayer(testDb, { token: await mintTokenFor("user_matt") })
  );
  asRobot = makeRun(
    buildWriteLayer(testDb, { token: await mintTokenFor("user_ada_robot") })
  );
});

const ok = (result: RunResult) => {
  expect(result.exitCode, result.stderr).toBe(0);
  return result;
};

const branchFromMain = async (name: string) => {
  await commitToMain(asMatt, testDb, s.courseId, "v1");
  return one<{ id: string; name: string; head: { name: string } }>(
    ok(await asMatt(["branch", "create", "--course", s.courseId, name])).stdout
  );
};

const videoOnBranch = async (branchId: string) => {
  const [row] = await testDb
    .select({ id: schema.videos.id, title: schema.videos.title })
    .from(schema.videos)
    .innerJoin(schema.lessons, eq(schema.videos.lessonId, schema.lessons.id))
    .innerJoin(
      schema.sections,
      eq(schema.lessons.sectionId, schema.sections.id)
    )
    .innerJoin(schema.commits, eq(schema.sections.commitId, schema.commits.id))
    .where(
      and(
        eq(schema.commits.branchId, branchId),
        eq(schema.commits.commitState, "draft"),
        eq(schema.videos.lineageId, s.lessonVideoLineageId)
      )
    );
  if (row === undefined) throw new Error("no Video on the Branch");
  return row;
};

const mainVideoTitle = async () => {
  const [row] = await testDb
    .select({ title: schema.videos.title })
    .from(schema.videos)
    .where(eq(schema.videos.id, s.lessonVideoId));
  return row?.title;
};

const rename = (title: string, branch: string) => [
  "--branch",
  branch,
  "video",
  "update",
  "--name",
  title,
  s.lessonVideoId,
];

describe("cvm --branch", () => {
  it("edits a Video on the Branch from an id read on main, leaving main unchanged", async () => {
    const branch = await branchFromMain("rework");
    expect(branch.head.name).toBe("v1");
    const onBranch = await videoOnBranch(branch.id);
    expect(onBranch.id).not.toBe(s.lessonVideoId);

    const result = ok(await asMatt(rename("renamed.mp4", "rework")));

    expect(one<{ id: string; title: string }>(result.stdout)).toMatchObject({
      id: onBranch.id,
      title: "renamed.mp4",
    });
    expect(result.stderr).toContain(s.lessonVideoId);
    expect(result.stderr).toContain(onBranch.id);
    expect(result.stderr.trimEnd().split("\n").at(-1)).toBe("branch: rework");
    expect((await videoOnBranch(branch.id)).title).toBe("renamed.mp4");
    expect(await mainVideoTitle()).toBe("intro.mp4");
  });

  it("refuses a row whose Lineage the Branch does not have, writing nothing", async () => {
    await branchFromMain("rework");
    const laterId = crypto.randomUUID();
    await testDb.insert(schema.videos).values({
      id: laterId,
      lessonId: s.lessonId,
      title: "later.mp4",
      originalFootagePath: "f.mp4",
    });

    const refused = await asMatt([
      "--branch",
      "rework",
      "video",
      "update",
      "--name",
      "renamed.mp4",
      laterId,
    ]);

    expect(refused.exitCode).toBe(3);
    expect(stderrError(refused.stderr)).toMatchObject({
      _tag: "OffTargetBranchError",
      fromBranch: "draft",
      branch: "rework",
    });
    const [row] = await testDb
      .select({ title: schema.videos.title })
      .from(schema.videos)
      .where(eq(schema.videos.id, laterId));
    expect(row?.title).toBe("later.mp4");
  });

  it("refuses a Course write with no --branch, exit 3, listing the open Branches", async () => {
    const noBranch = makeRun(
      buildWriteLayer(testDb, { token: await mintTokenFor("user_matt") }),
      { branch: null }
    );

    const refused = await noBranch([
      "video",
      "update",
      "--name",
      "nowhere.mp4",
      s.lessonVideoId,
    ]);

    expect(refused.exitCode).toBe(3);
    const error = stderrError<{
      _tag: string;
      reason: string;
      openBranches: string[];
    }>(refused.stderr);
    expect(error).toMatchObject({
      _tag: "BranchRefusedError",
      reason: "branch-required",
    });
    expect(error.openBranches).toEqual(
      expect.arrayContaining(["main", "draft"])
    );
    expect(await mainVideoTitle()).toBe("intro.mp4");
  });

  it("refuses --branch main on a write, exit 3, because main is read-only", async () => {
    await commitToMain(asMatt, testDb, s.courseId, "v1");

    const refused = await asMatt(rename("main.mp4", "main"));

    expect(refused.exitCode).toBe(3);
    expect(stderrError(refused.stderr)).toMatchObject({
      _tag: "BranchRefusedError",
      branch: "main",
      reason: "main-read-only",
    });
  });

  it("reads main's head with no --branch", async () => {
    const noBranch = makeRun(
      buildWriteLayer(testDb, { token: await mintTokenFor("user_matt") }),
      { branch: null }
    );
    const tree = async () =>
      ok(await noBranch(["course", "tree", "--depth", "all", s.courseId]))
        .stdout;
    await commitToMain(asMatt, testDb, s.courseId, "v1");
    ok(
      await asMatt(["video", "update", "--name", "later.mp4", s.lessonVideoId])
    );

    expect(await tree()).toContain("intro.mp4");
    expect(await tree()).not.toContain("later.mp4");
  });

  it("reads the Branch with --branch, and main without it", async () => {
    await branchFromMain("rework");
    ok(await asMatt(rename("renamed.mp4", "rework")));

    const titles = async (argv: ReadonlyArray<string>) =>
      ok(
        await asMatt([...argv, "course", "tree", "--depth", "all", s.courseId])
      ).stdout;

    expect(await titles(["--branch", "rework"])).toContain("renamed.mp4");
    expect(await titles(["--branch", "main"])).not.toContain("renamed.mp4");
  });

  it("commits the Branch, moving its head and not main's", async () => {
    await branchFromMain("rework");
    ok(await asMatt(rename("renamed.mp4", "rework")));

    ok(
      await asMatt([
        "--branch",
        "rework",
        "course",
        "commit",
        "--message",
        "rework-1",
        s.courseId,
      ])
    );

    expect(
      ndjson(
        ok(await asMatt(["branch", "list", "--course", s.courseId])).stdout
      )
    ).toMatchObject([
      { name: "main", head: { name: "v1" } },
      { name: "draft" },
      { name: "rework", head: { name: "rework-1" } },
    ]);
  });

  it("refuses a Member's write to someone else's Branch with exit 10, until they are its Branch Editor", async () => {
    await branchFromMain("rework");
    ok(
      await asMatt(["course", "member", "add", "--person", "ada", s.courseId])
    );

    const refused = await asRobot(rename("robot.mp4", "rework"));
    expect(refused.exitCode).toBe(10);
    expect(stderrError(refused.stderr)).toMatchObject({
      _tag: "NotAllowedError",
      action: "branch.edit",
    });

    ok(
      await asMatt([
        "branch",
        "editor",
        "add",
        "--course",
        s.courseId,
        "--person",
        "ada",
        "rework",
      ])
    );
    ok(await asRobot(rename("robot.mp4", "rework")));
    expect(await mainVideoTitle()).toBe("intro.mp4");
  });

  it("lets a Member edit a Branch they created, though they cannot edit main", async () => {
    await commitToMain(asMatt, testDb, s.courseId, "v1");
    ok(
      await asMatt(["course", "member", "add", "--person", "ada", s.courseId])
    );

    const created = one<{ owner: unknown }>(
      ok(await asRobot(["branch", "create", "--course", s.courseId, "mine"]))
        .stdout
    );

    expect(JSON.stringify(created.owner)).toContain("ada/robot");
    ok(await asRobot(rename("mine.mp4", "mine")));
  });

  it("refuses writes to a deleted Branch", async () => {
    const branch = await branchFromMain("rework");

    const deleted = one<{ state: string }>(
      ok(await asMatt(["branch", "delete", "--course", s.courseId, "rework"]))
        .stdout
    );
    expect(deleted.state).toBe("deleted");

    const refused = await asMatt(rename("late.mp4", "rework"));
    expect(refused.exitCode).toBe(3);
    expect(stderrError(refused.stderr)).toMatchObject({
      _tag: "BranchRefusedError",
      branch: "rework",
      reason: "closed",
      openBranches: ["main", "draft"],
    });
    const [row] = await testDb
      .select({ state: schema.branches.state })
      .from(schema.branches)
      .where(eq(schema.branches.id, branch.id));
    expect(row?.state).toBe("deleted");
  });

  it("records the Branch on the Edit Log", async () => {
    await branchFromMain("rework");
    ok(await asMatt(rename("renamed.mp4", "rework")));
    ok(
      await asMatt(["video", "update", "--name", "main.mp4", s.lessonVideoId])
    );

    const edits = ndjson(
      ok(
        await asMatt(["edit-log", "--course", s.courseId, "--action", "update"])
      ).stdout
    );
    expect(edits).toHaveLength(2);
    expect(edits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "video", branch: "draft" }),
        expect.objectContaining({ kind: "video", branch: "rework" }),
      ])
    );
  });
});
