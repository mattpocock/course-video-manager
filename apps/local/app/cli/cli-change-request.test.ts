import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { ActingUser } from "@cvm/core/services/acting-user";
import * as nodeFs from "node:fs";
import * as nodePath from "node:path";
import * as os from "node:os";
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
  commitToMain,
} from "./cli-write-test-harness";

let testDb: TestDb;
let s: WriteSeed;
let cvm: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let asAda: (argv: ReadonlyArray<string>) => Promise<RunResult>;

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
  await testDb.delete(schema.users).where(eq(schema.users.name, "ada"));
  await testDb.insert(schema.users).values({
    id: "user_ada",
    name: "ada",
    displayName: "Ada",
    kind: "person",
  });
  s = await seedWrite(testDb);
  await testDb.insert(schema.courseMembers).values({
    courseId: s.courseId,
    userId: "user_ada",
    canMerge: false,
    grantedById: "user_matt",
  });
  cvm = makeRun(
    buildWriteLayer(testDb, { token: await mintTokenFor("user_matt") })
  );
  asAda = makeRun(
    buildWriteLayer(testDb, { token: await mintTokenFor("user_ada") })
  );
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

const videoTitles = async (branch: string) => {
  const tree = one(
    ok(
      await cvm([...on(branch), "course", "tree", "--depth", "all", s.courseId])
    ).stdout
  );
  const titles: string[] = [];
  const walk = (node: unknown) => {
    if (Reflect.get(Object(node), "kind") === "video") {
      const named: unknown =
        Reflect.get(Object(node), "title") ?? Reflect.get(Object(node), "name");
      titles.push(String(named));
    }
    const children: unknown = Reflect.get(Object(node), "children");
    if (Array.isArray(children)) children.forEach(walk);
  };
  walk(tree);
  return titles;
};

interface ChangeRequest {
  id: string;
  branch: string;
  title: string;
  description: string;
  author: string;
  state: string;
  mergeCommit: string | null;
  mergedBy: string | null;
}

const reworkBranch = async () => {
  await committed("v1");
  ok(await cvm(["branch", "create", "--course", s.courseId, "rework"]));
  await renameVideo("ours.mp4", "rework");
  return committed("Rename the intro", "rework");
};

const open = (branch: string, title = "Rename the intro", ...more: string[]) =>
  cvm([
    ...on(branch),
    "change-request",
    "open",
    "--course",
    s.courseId,
    "--title",
    title,
    ...more,
  ]);

const opened = async (branch: string) =>
  one<ChangeRequest>(ok(await open(branch)).stdout);

const merge = (id: string) => cvm(["change-request", "merge", id]);

interface TreeNode {
  id: string;
  kind: string;
  name: string;
  children?: TreeNode[];
}

const nodesOf = async (...args: string[]) => {
  const root = one<TreeNode>(
    ok(await cvm([...args, "course", "tree", "--depth", "all", s.courseId]))
      .stdout
  );
  const all: TreeNode[] = [];
  const walk = (n: TreeNode) => {
    all.push(n);
    n.children?.forEach(walk);
  };
  walk(root);
  return all;
};

const refusalOf = (result: RunResult) => {
  expect(result.exitCode, result.stderr).toBe(3);
  return one<{ _tag: string; reason: string; message: string }>(result.stderr);
};

const describeLesson = (description: string, branch?: string) =>
  cvm([
    ...on(branch),
    "lesson",
    "update",
    "--description",
    description,
    s.lessonId,
  ]);

describe("cvm change-request (a Branch reaches main only through one)", () => {
  it("opens, diffs and merges: main's head is a merge Commit with two parents, the Branch is merged and its Draft is gone", async () => {
    const reworkHead = await reworkBranch();
    const mainBefore = await committed("v1.1");

    const cr = one<ChangeRequest>(
      ok(await open("rework", "Rename the intro", "--description", "Shorter"))
        .stdout
    );
    expect(cr).toMatchObject({
      branch: "rework",
      title: "Rename the intro",
      description: "Shorter",
      author: "matt",
      state: "open",
      mergeCommit: null,
    });
    expect(
      ndjson(
        ok(await cvm(["change-request", "list", "--course", s.courseId])).stdout
      )
    ).toMatchObject([{ id: cr.id, state: "open" }]);

    const diff = one<{
      changes: { entity: string; change: string; label: string }[];
      preview: { kind: string; children: unknown[] }[];
      conflicts: unknown[];
    }>(ok(await cvm(["change-request", "diff", cr.id])).stdout);
    expect(diff.changes).toMatchObject([
      { entity: "video", change: "changed", label: "ours.mp4" },
    ]);
    expect(diff.conflicts).toEqual([]);
    expect(JSON.stringify(diff.preview)).toContain('"label":"ours.mp4"');

    const merged = one<ChangeRequest>(ok(await merge(cr.id)).stdout);
    expect(merged).toMatchObject({ state: "merged", mergedBy: "matt" });
    if (merged.mergeCommit === null) throw new Error("no merge Commit");

    const mergeCommit = one<{ parents: string[] }>(
      ok(await cvm(["commit", "get", merged.mergeCommit])).stdout
    );
    expect(mergeCommit.parents).toEqual([mainBefore.id, reworkHead.id]);
    const branches = ndjson(
      ok(await cvm(["branch", "list", "--course", s.courseId])).stdout
    );
    expect(branches).toMatchObject([
      { name: "main", head: { id: merged.mergeCommit } },
      { name: "draft", state: "open" },
      { name: "rework", state: "merged" },
    ]);
    expect(await videoTitles("main")).toEqual(["ours.mp4"]);

    const closed = await cvm([
      ...on("rework"),
      "branch",
      "status",
      "--course",
      s.courseId,
    ]);
    expect(closed.exitCode).toBe(3);
    expect(closed.stderr).toContain(`"reason":"closed"`);

    const edits = ndjson(
      ok(await cvm(["edit-log", "--lineage", cr.id])).stdout
    );
    expect(edits).toMatchObject([
      { kind: "change-request", action: "merge", branch: "rework" },
      { kind: "change-request", action: "create", branch: "rework" },
    ]);
  });
  it("refuses a merge while the Branch has uncommitted changes, naming Commit and Update from main", async () => {
    await reworkBranch();
    const cr = await opened("rework");
    await renameVideo("half-done.mp4", "rework");

    const refused = refusalOf(await merge(cr.id));
    expect(refused).toMatchObject({
      _tag: "ChangeRequestRefusedError",
      reason: "uncommitted-changes",
    });
    expect(refused.message).toContain("Update from main");
    expect(await videoTitles("main")).toEqual(["intro.mp4"]);
  });

  it("refuses a merge that conflicts with main and tells the author to run Update from main; once that is resolved and Committed on the Branch, it merges", async () => {
    await reworkBranch();
    await renameVideo("theirs.mp4");
    const mainHead = await committed("v2");
    const cr = await opened("rework");

    const diff = one<{ conflicts: { rule: string; field: string }[] }>(
      ok(await cvm(["change-request", "diff", cr.id])).stdout
    );
    expect(diff.conflicts).toMatchObject([{ rule: "field", field: "title" }]);
    const conflicting = refusalOf(await merge(cr.id));
    expect(conflicting.reason).toBe("conflicts-with-main");
    expect(conflicting.message).toContain("Update from main");

    ok(
      await cvm([
        "--branch",
        "rework",
        "branch",
        "update",
        "--course",
        s.courseId,
      ])
    );
    const unresolved = refusalOf(await merge(cr.id));
    expect(unresolved.reason).toBe("unresolved-conflicts");

    const [conflict] = ndjson(
      ok(
        await cvm([
          "--branch",
          "rework",
          "conflict",
          "list",
          "--course",
          s.courseId,
        ])
      ).stdout
    ).map((row) => one<{ id: string }>(JSON.stringify(row)));
    if (conflict === undefined) throw new Error("no Conflict listed");
    ok(
      await cvm([
        "--branch",
        "rework",
        "conflict",
        "resolve",
        "--course",
        s.courseId,
        "--take",
        "ours",
        conflict.id,
      ])
    );
    expect(refusalOf(await merge(cr.id)).reason).toBe("pending-merge");
    const mergedMain = await committed("Merge main", "rework");

    const merged = one<ChangeRequest>(ok(await merge(cr.id)).stdout);
    const parents = one<{ parents: string[] }>(
      ok(await cvm(["commit", "get", merged.mergeCommit ?? ""])).stdout
    ).parents;
    expect(parents).toEqual([mainHead.id, mergedMain.id]);
    expect(await videoTitles("main")).toEqual(["ours.mp4"]);
  });

  it("merges over a main that moved cleanly, keeping main's change and the Branch's", async () => {
    await reworkBranch();
    ok(await describeLesson("Written on main"));
    await committed("v2");
    const cr = await opened("rework");

    const merged = one<ChangeRequest>(ok(await merge(cr.id)).stdout);
    const landed = one<{ changes: { entity: string; label: string }[] }>(
      ok(await cvm(["change-request", "diff", cr.id])).stdout
    );
    expect(landed.changes).toMatchObject([
      { entity: "video", label: "ours.mp4" },
    ]);
    expect(landed.changes).toHaveLength(1);
    const lessonOnMain = one<{ description: string }>(
      ok(await cvm(["lesson", "get", s.lessonId])).stdout
    );
    expect(lessonOnMain.description).toBe("Written on main");
    expect(await videoTitles("main")).toEqual(["ours.mp4"]);
    const inMergeCommit = await nodesOf("--branch", "main");
    expect(
      inMergeCommit.filter((n) => n.kind === "video").map((n) => n.name)
    ).toEqual(["ours.mp4"]);
    expect(
      (await nodesOf("--commit", merged.mergeCommit ?? ""))
        .filter((n) => n.kind === "video")
        .map((n) => n.name)
    ).toEqual(["ours.mp4"]);
  });

  it("lets any Member open one but refuses the merge (exit 10) to a Member without Can Merge", async () => {
    await reworkBranch();
    const cr = one<ChangeRequest>(
      ok(
        await asAda([
          "--branch",
          "rework",
          "change-request",
          "open",
          "--course",
          s.courseId,
          "--title",
          "From Ada",
        ])
      ).stdout
    );
    expect(cr.author).toBe("ada");

    const refused = await asAda(["change-request", "merge", cr.id]);
    expect(refused.exitCode, refused.stderr).toBe(10);
    expect(refused.stderr).toContain("NotAllowedError");
    expect(
      one<ChangeRequest>(ok(await cvm(["change-request", "get", cr.id])).stdout)
        .state
    ).toBe("open");
  });

  it("lets an Agent merge only where the Course allows it, with an approval note that the Edit Log keeps", async () => {
    await testDb.insert(schema.users).values({
      id: "user_matts_bot",
      name: "matt/bot",
      displayName: "Matt's bot",
      kind: "agent",
      ownerId: "user_matt",
    });
    const asBot = makeRun(
      buildWriteLayer(testDb, { token: await mintTokenFor("user_matts_bot") })
    );
    await reworkBranch();
    const cr = await opened("rework");
    const note = "Matt approved it on the board: cookout #cvm 123";

    const off = await asBot([
      "change-request",
      "merge",
      "--approval-note",
      note,
      cr.id,
    ]);
    expect(off.exitCode, off.stderr).toBe(10);
    expect(one<{ message: string }>(off.stderr).message).toContain(
      `"Agents may merge Change Requests" setting is off`
    );

    const byBot = await asBot([
      "course",
      "set",
      "--agents-may-merge",
      "on",
      s.courseId,
    ]);
    expect(byBot.exitCode, byBot.stderr).toBe(10);
    expect(
      one<{ agentsMayMerge: boolean }>(
        ok(await cvm(["course", "set", "--agents-may-merge", "on", s.courseId]))
          .stdout
      ).agentsMayMerge
    ).toBe(true);

    const noNote = refusalOf(await asBot(["change-request", "merge", cr.id]));
    expect(noNote.reason).toBe("approval-note-required");
    expect(noNote.message).toContain("--approval-note");

    const merged = one<ChangeRequest>(
      ok(
        await asBot(["change-request", "merge", "--approval-note", note, cr.id])
      ).stdout
    );
    expect(merged).toMatchObject({ state: "merged", mergedBy: "matt/bot" });
    expect(
      ndjson(ok(await cvm(["edit-log", "--lineage", cr.id])).stdout)
    ).toMatchObject([
      { action: "merge", user: "matt/bot", note },
      { action: "create", user: "matt", note: null },
    ]);
  });

  it("opens at most one per Branch, never for main, and lets only its author or an Admin close it unmerged", async () => {
    await reworkBranch();
    expect(refusalOf(await open("main")).reason).toBe("main");
    const cr = await opened("rework");
    expect(refusalOf(await open("rework")).reason).toBe("already-open");

    const notAuthor = await asAda(["change-request", "close", cr.id]);
    expect(notAuthor.exitCode, notAuthor.stderr).toBe(10);
    expect(notAuthor.stderr).toContain("only its author");

    const byAuthor = one<ChangeRequest>(
      ok(await cvm(["change-request", "close", cr.id])).stdout
    );
    expect(byAuthor.state).toBe("closed");
    expect(refusalOf(await merge(cr.id)).reason).toBe("not-open");

    const fromAda = one<ChangeRequest>(
      ok(
        await asAda([
          "--branch",
          "rework",
          "change-request",
          "open",
          "--course",
          s.courseId,
          "--title",
          "From Ada",
        ])
      ).stdout
    );
    expect(fromAda.author).toBe("ada");
    const byAdmin = one<ChangeRequest>(
      ok(await cvm(["change-request", "close", fromAda.id])).stdout
    );
    expect(byAdmin.state).toBe("closed");
    expect(
      ndjson(
        ok(
          await cvm([
            "change-request",
            "list",
            "--course",
            s.courseId,
            "--state",
            "closed",
          ])
        ).stdout
      )
    ).toHaveLength(2);
    expect(
      ndjson(ok(await cvm(["edit-log", "--lineage", cr.id])).stdout)
    ).toMatchObject([{ action: "close" }, { action: "create" }]);
  });

  it("keeps the merged Branch's Footage on disk, and main's merge Commit carries its Clips", async () => {
    await committed("v1");
    ok(await cvm(["branch", "create", "--course", s.courseId, "rework"]));
    const dir = nodeFs.mkdtempSync(
      nodePath.join(os.tmpdir(), "cvm-cr-footage-")
    );
    try {
      const footage = nodePath.join(dir, "take-1.mp4");
      nodeFs.writeFileSync(footage, "not really a video");
      const video = (await nodesOf("--branch", "rework")).find(
        (n) => n.kind === "video"
      );
      if (video === undefined) throw new Error("no Video on the Branch");
      await Effect.gen(function* () {
        const clipOps = yield* ClipOperationsService;
        yield* clipOps.appendClips({
          videoId: video.id,
          insertionPoint: { type: "start" },
          clips: [{ inputVideo: footage, startTime: 0, endTime: 4 }],
        });
      }).pipe(
        Effect.provide(
          ClipOperationsService.Default.pipe(
            Layer.provide(
              Layer.succeed(DrizzleService, DrizzleService.make(testDb))
            ),
            Layer.merge(ActingUser.test)
          )
        ),
        Effect.runPromise
      );
      await committed("Film a take", "rework");
      const cr = await opened("rework");

      const merged = one<ChangeRequest>(ok(await merge(cr.id)).stdout);

      const clips = (
        await nodesOf("--commit", merged.mergeCommit ?? "")
      ).filter((n) => n.kind === "clip");
      expect(clips.map((c) => c.name)).toEqual([footage]);
      expect(nodeFs.existsSync(footage)).toBe(true);
    } finally {
      nodeFs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
