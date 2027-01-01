import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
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
  commitToMain,
} from "./cli-write-test-harness";

let testDb: TestDb;
let s: WriteSeed;
let cvm: (argv: ReadonlyArray<string>) => Promise<RunResult>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  cvm = makeRun(buildWriteLayer(testDb));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedWrite(testDb);
  await testDb
    .update(schema.courses)
    .set({ agentsMayMerge: true })
    .where(eq(schema.courses.id, s.courseId));
});

const ok = (result: RunResult) => {
  expect(result.exitCode, result.stderr).toBe(0);
  return result;
};

const on = (branch: string | undefined) =>
  branch === undefined ? [] : ["--branch", branch];

const committed = async (name: string, branch?: string) =>
  branch === undefined
    ? commitToMain(cvm, testDb, s.courseId, name)
    : one<{ id: string }>(
        ok(
          await cvm([
            ...on(branch),
            "course",
            "commit",
            "--message",
            name,
            s.courseId,
          ])
        ).stdout
      );

const renameVideo = (title: string, branch?: string) =>
  cvm([...on(branch), "video", "update", "--name", title, s.lessonVideoId]);

const retitleLesson = (title: string, branch?: string) =>
  cvm([...on(branch), "lesson", "update", "--title", title, s.lessonId]);

interface Revert {
  branch: string;
  revertedCommitId: string;
  restoredCommitId: string;
  commit: { id: string; name: string } | null;
  changeRequest: { id: string; title: string; state: string };
  conflicts: { id: string; kind: string; field: string }[];
}

const reverted = async (commitId: string) =>
  one<Revert>(ok(await cvm(["commit", "revert", commitId])).stdout);

const merged = async (changeRequestId: string) => {
  const cr = one<{ state: string; mergeCommit: string | null }>(
    ok(
      await cvm([
        "change-request",
        "merge",
        "--approval-note",
        "approved in the test",
        changeRequestId,
      ])
    ).stdout
  );
  expect(cr.state).toBe("merged");
  if (cr.mergeCommit === null) throw new Error("no merge Commit");
  return cr.mergeCommit;
};

interface TreeNode {
  kind: string;
  name?: string;
  title?: string;
  children?: TreeNode[];
}

const nodesOn = async (branch: string) => {
  const root = one<TreeNode>(
    ok(
      await cvm([...on(branch), "course", "tree", "--depth", "all", s.courseId])
    ).stdout
  );
  const all: TreeNode[] = [];
  const walk = (n: TreeNode) => {
    all.push(n);
    n.children?.forEach(walk);
  };
  walk(root);
  return all;
};

const videoTitles = async (branch: string) =>
  (await nodesOn(branch))
    .filter((n) => n.kind === "video")
    .map((n) => n.title ?? n.name);

const lessonTitles = async (branch: string) =>
  (await nodesOn(branch))
    .filter((n) => n.kind === "lesson")
    .map((n) => n.title ?? n.name);

const diffOf = async (changeRequestId: string) =>
  one<{ changes: { entity: string; change: string; label: string }[] }>(
    ok(await cvm(["change-request", "diff", changeRequestId])).stdout
  ).changes;

describe("cvm commit revert (any Commit, through a Branch and a Change Request)", () => {
  it("reverts an older Commit while later Commits stay: the Change Request diff shows only the reverted change, and merging it lands it on main", async () => {
    await committed("v1");
    ok(await renameVideo("renamed.mp4"));
    const v2 = await committed("v2");
    ok(await retitleLesson("Later"));
    const v3 = await committed("v3");

    const revert = await reverted(v2.id);

    expect(revert).toMatchObject({
      branch: `revert-${v2.id.slice(0, 8)}`,
      revertedCommitId: v2.id,
      commit: { name: 'Revert "v2"' },
      changeRequest: { title: 'Revert "v2"', state: "open" },
      conflicts: [],
    });
    expect(await diffOf(revert.changeRequest.id)).toMatchObject([
      { entity: "video", change: "changed", label: "intro.mp4" },
    ]);
    const branches = ndjson(
      ok(await cvm(["branch", "list", "--course", s.courseId])).stdout
    );
    expect(branches).toMatchObject([
      { name: "main", head: { id: v3.id } },
      { name: "draft", state: "open" },
      { name: revert.branch, owner: "matt/legacy", state: "open" },
    ]);

    const mergeCommit = await merged(revert.changeRequest.id);

    expect(await videoTitles("main")).toEqual(["intro.mp4"]);
    expect(await lessonTitles("main")).toEqual(["later"]);
    const head = one<{ parents: string[] }>(
      ok(await cvm(["commit", "get", mergeCommit])).stdout
    );
    expect(head.parents).toEqual([v3.id, revert.commit?.id]);
  });

  it("reverts a merge Commit, undoing its whole Change Request, then reverts the Revert to bring it back", async () => {
    await committed("v1");
    ok(await cvm(["branch", "create", "--course", s.courseId, "rework"]));
    ok(await renameVideo("first.mp4", "rework"));
    await committed("First rename", "rework");
    ok(await renameVideo("second.mp4", "rework"));
    await committed("Second rename", "rework");
    const cr = one<{ id: string }>(
      ok(
        await cvm([
          ...on("rework"),
          "change-request",
          "open",
          "--course",
          s.courseId,
          "--title",
          "Rename the intro",
        ])
      ).stdout
    );
    const mergeCommit = await merged(cr.id);
    expect(await videoTitles("main")).toEqual(["second.mp4"]);

    const undo = await reverted(mergeCommit);
    await merged(undo.changeRequest.id);
    expect(await videoTitles("main")).toEqual(["intro.mp4"]);

    const commits = ndjson(
      ok(await cvm(["commit", "list", "--course", s.courseId])).stdout
    ).map((row) => one<{ id: string; message: string }>(JSON.stringify(row)));
    const revertCommit = commits.find((c) =>
      c.message.startsWith('Revert "Merge Rename the intro"\n\n')
    );
    if (revertCommit === undefined) throw new Error("no revert Commit");
    const redo = await reverted(revertCommit.id);
    expect(redo.commit?.name).toBe('Revert "Revert "Merge Rename the intro""');
    await merged(redo.changeRequest.id);
    expect(await videoTitles("main")).toEqual(["second.mp4"]);
  });

  it("reverts one Commit from inside a merged Change Request, undoing just that Commit", async () => {
    await committed("v1");
    ok(await cvm(["branch", "create", "--course", s.courseId, "rework"]));
    ok(await renameVideo("renamed.mp4", "rework"));
    const rename = await committed("Rename", "rework");
    ok(await retitleLesson("Kept", "rework"));
    await committed("Retitle", "rework");
    const cr = one<{ id: string }>(
      ok(
        await cvm([
          ...on("rework"),
          "change-request",
          "open",
          "--course",
          s.courseId,
          "--title",
          "Rework",
        ])
      ).stdout
    );
    await merged(cr.id);

    const revert = await reverted(rename.id);
    await merged(revert.changeRequest.id);

    expect(await videoTitles("main")).toEqual(["intro.mp4"]);
    expect(await lessonTitles("main")).toEqual(["kept"]);
  });

  it("puts a Revert's Conflicts with later Commits on the revert Branch, where they are resolved and Committed like any other before the merge", async () => {
    await committed("v1");
    ok(await renameVideo("renamed.mp4"));
    const v2 = await committed("v2");
    ok(await renameVideo("renamed-again.mp4"));
    const v3 = await committed("v3");

    const revert = await reverted(v2.id);

    expect(revert.commit).toBeNull();
    expect(revert.changeRequest.state).toBe("open");
    const listed = ndjson(
      ok(
        await cvm([
          ...on(revert.branch),
          "conflict",
          "list",
          "--course",
          s.courseId,
        ])
      ).stdout
    );
    expect(listed).toMatchObject([
      {
        kind: "video",
        field: "title",
        base: "renamed.mp4",
        ours: "renamed-again.mp4",
        theirs: "intro.mp4",
      },
    ]);
    const [conflict] = revert.conflicts;
    if (conflict === undefined) throw new Error("no Conflict");
    ok(
      await cvm([
        ...on(revert.branch),
        "conflict",
        "resolve",
        "--course",
        s.courseId,
        "--take",
        "theirs",
        conflict.id,
      ])
    );
    const resolved = await committed('Revert "v2"', revert.branch);
    const commit = one<{ parents: string[] }>(
      ok(await cvm(["commit", "get", resolved.id])).stdout
    );
    expect(commit.parents).toEqual([v3.id]);

    await merged(revert.changeRequest.id);
    expect(await videoTitles("main")).toEqual(["intro.mp4"]);
  });

  it("refuses a Commit that never reached main, exiting 3 and writing nothing", async () => {
    await committed("v1");
    ok(await cvm(["branch", "create", "--course", s.courseId, "rework"]));
    ok(await renameVideo("renamed.mp4", "rework"));
    const elsewhere = await committed("Rename", "rework");

    const result = await cvm(["commit", "revert", elsewhere.id]);

    expect(result.exitCode, result.stderr).toBe(3);
    expect(one<{ _tag: string; reason: string }>(result.stderr)).toMatchObject({
      _tag: "RevertRefusedError",
      reason: "not-on-main",
    });
    expect(
      ndjson(ok(await cvm(["branch", "list", "--course", s.courseId])).stdout)
    ).toHaveLength(3);
  });

  it("'cvm course revert' is gone: it exits 3, writes nothing and points at 'cvm commit revert'", async () => {
    await committed("v1");
    ok(await renameVideo("renamed.mp4"));
    const v2 = await committed("v2");

    const result = await cvm([
      "course",
      "revert",
      "--yes",
      "--commit",
      v2.id,
      s.courseId,
    ]);

    expect(result.exitCode).toBe(3);
    expect(result.stderr).toContain("cvm commit revert <commitId>");
    expect(await videoTitles("main")).toEqual(["renamed.mp4"]);
  });
});
