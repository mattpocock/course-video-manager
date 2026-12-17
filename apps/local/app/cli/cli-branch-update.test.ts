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
  type RunResult,
  type WriteSeed,
} from "./cli-write-test-harness";

let testDb: TestDb;
let s: WriteSeed;
let cvm: (argv: ReadonlyArray<string>) => Promise<RunResult>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedWrite(testDb);
  const token = generateApiToken();
  await testDb.insert(schema.apiTokens).values({
    id: token.id,
    tokenHash: token.tokenHash,
    name: "token for matt",
    expiresAt: toDate(nowMs() + 60 * 60 * 1000),
    ownerId: "user_matt",
  });
  cvm = makeRun(buildWriteLayer(testDb, { token: token.secret }));
});

const ok = (result: RunResult) => {
  expect(result.exitCode, result.stderr).toBe(0);
  return result;
};

const on = (branch: string | undefined) =>
  branch === undefined ? [] : ["--branch", branch];

const renameVideo = async (title: string, branch?: string) =>
  ok(
    await cvm([
      ...on(branch),
      "video",
      "update",
      "--name",
      title,
      s.lessonVideoId,
    ])
  );

const commit = async (name: string, branch?: string) =>
  one<{ id: string }>(
    ok(
      await cvm([...on(branch), "course", "commit", "--name", name, s.courseId])
    ).stdout
  );

const update = (branch: string) =>
  cvm(["--branch", branch, "branch", "update", "--course", s.courseId]);

interface Status {
  head: string | null;
  mergeBase: string | null;
  mainHead: string | null;
  uncommittedChanges: number;
  commitsAhead: number;
  mainMoved: boolean;
}

const status = async (branch: string) =>
  one<Status>(
    ok(await cvm([...on(branch), "branch", "status", "--course", s.courseId]))
      .stdout
  );

interface TreeNode {
  kind: string;
  title?: string;
  name?: string;
  children?: TreeNode[];
}

const titles = async (branch?: string) => {
  const tree = one<TreeNode>(
    ok(
      await cvm([...on(branch), "course", "tree", "--depth", "all", s.courseId])
    ).stdout
  );
  const all: string[] = [];
  const walk = (node: TreeNode) => {
    if (node.kind !== "course")
      all.push(`${node.kind}:${node.title ?? node.name}`);
    node.children?.forEach(walk);
  };
  walk(tree);
  return all;
};

const goalTitles = async (branch?: string) =>
  ndjson(
    ok(
      await cvm([
        ...on(branch),
        "learning-goal",
        "list",
        "--course",
        s.courseId,
      ])
    ).stdout
  ).map((g) => String(Reflect.get(Object(g), "title")));

describe("cvm branch update (Update from main)", () => {
  it("merges a moved main into the Branch as a Merge Commit with two parents", async () => {
    await commit("v1");
    ok(await cvm(["branch", "create", "--course", s.courseId, "rework"]));
    await renameVideo("rework.mp4", "rework");
    const reworkHead = await commit("Rename the intro video", "rework");

    ok(
      await cvm([
        "learning-goal",
        "create",
        "--course",
        s.courseId,
        "--title",
        "Explain closures",
      ])
    );
    const mainHead = await commit("v2");

    const result = ok(await update("rework"));
    expect(result.stderr).toContain("branch: rework");
    const merged = one<{
      branch: string;
      commit: { id: string; name: string; parents: string[] };
      mergeBase: string;
    }>(result.stdout);
    expect(merged).toMatchObject({
      branch: "rework",
      commit: {
        name: "Update rework from main",
        parents: [reworkHead.id, mainHead.id],
      },
      mergeBase: mainHead.id,
    });

    const got = one<{ id: string; parents: string[] }>(
      ok(await cvm(["commit", "get", merged.commit.id])).stdout
    );
    expect(got.parents).toEqual([reworkHead.id, mainHead.id]);

    expect(await status("rework")).toMatchObject({
      head: merged.commit.id,
      mergeBase: mainHead.id,
      mainHead: mainHead.id,
      uncommittedChanges: 0,
      mainMoved: false,
    });
    expect(await goalTitles("rework")).toEqual(["Explain closures"]);
    expect(await titles("rework")).toContain("video:rework.mp4");
    expect(await titles()).not.toContain("video:rework.mp4");

    const diff = ndjson(
      ok(
        await cvm([
          "--branch",
          "rework",
          "branch",
          "diff",
          "--course",
          s.courseId,
        ])
      ).stdout
    );
    expect(diff).toEqual([
      expect.objectContaining({ entity: "video", change: "changed" }),
    ]);

    const again = await update("rework");
    expect(again.exitCode).toBe(3);
    expect(again.stderr).toContain("up to date");
  });

  it("refuses while the Branch has uncommitted changes, and writes nothing", async () => {
    await commit("v1");
    ok(await cvm(["branch", "create", "--course", s.courseId, "rework"]));
    ok(
      await cvm([
        "learning-goal",
        "create",
        "--course",
        s.courseId,
        "--title",
        "Explain closures",
      ])
    );
    await commit("v2");
    await renameVideo("uncommitted.mp4", "rework");
    const before = await status("rework");

    const refused = await update("rework");
    expect(refused.exitCode).toBe(3);
    expect(refused.stderr).toContain("BranchUpdateRefusedError");
    expect(refused.stderr).toContain(`"reason":"uncommitted-changes"`);

    expect(await status("rework")).toEqual(before);
    expect(await goalTitles("rework")).toEqual([]);
  });

  it("refuses an update whose Merge has a Conflict, and lists it", async () => {
    await commit("v1");
    ok(await cvm(["branch", "create", "--course", s.courseId, "rework"]));
    await renameVideo("ours.mp4", "rework");
    await commit("Ours", "rework");
    await renameVideo("theirs.mp4");
    await commit("v2");

    const refused = await update("rework");
    expect(refused.exitCode).toBe(3);
    expect(refused.stderr).toContain("BranchUpdateRefusedError");
    expect(refused.stderr).toContain(`"reason":"conflicts"`);
    expect(refused.stderr).toContain(`"field":"title"`);
    expect(await titles("rework")).toContain("video:ours.mp4");
    expect((await status("rework")).mainMoved).toBe(true);
  });

  it("refuses on main", async () => {
    await commit("v1");
    const refused = await cvm(["branch", "update", "--course", s.courseId]);
    expect(refused.exitCode).toBe(3);
  });
});
