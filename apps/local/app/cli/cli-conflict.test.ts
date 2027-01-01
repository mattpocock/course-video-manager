import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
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

const commit = (name: string, branch?: string) =>
  cvm([...on(branch), "course", "commit", "--message", name, s.courseId]);

const committed = async (name: string, branch?: string) =>
  branch === undefined
    ? commitToMain(cvm, testDb, s.courseId, name)
    : one<{ id: string }>(ok(await commit(name, branch)).stdout);

const videoTitle = async (branch: string) => {
  const tree = one<{ children?: unknown[] }>(
    ok(
      await cvm([...on(branch), "course", "tree", "--depth", "all", s.courseId])
    ).stdout
  );
  const titles: string[] = [];
  const walk = (node: unknown) => {
    const kind: unknown = Reflect.get(Object(node), "kind");
    if (kind === "video") {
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

interface Conflict {
  id: string;
  rule: string;
  kind: string;
  field: string;
  ours: unknown;
  theirs: unknown;
  resolution: string | null;
}

const list = async (branch: string) =>
  ndjson(
    ok(await cvm([...on(branch), "conflict", "list", "--course", s.courseId]))
      .stdout
  ).map((row) => one<Conflict>(JSON.stringify(row)));

const resolve = (branch: string, id: string, ...how: string[]) =>
  cvm([
    ...on(branch),
    "conflict",
    "resolve",
    "--course",
    s.courseId,
    ...how,
    id,
  ]);

const bothRename = async () => {
  await committed("v1");
  ok(await cvm(["branch", "create", "--course", s.courseId, "rework"]));
  await renameVideo("ours.mp4", "rework");
  const reworkHead = await committed("Ours", "rework");
  await renameVideo("theirs.mp4");
  const mainHead = await committed("v2");
  return { reworkHead, mainHead };
};

const update = (branch: string) =>
  cvm(["--branch", branch, "branch", "update", "--course", s.courseId]);

describe("cvm conflict (Conflicts on a Branch)", () => {
  it("stores a both-sides edit as a Conflict; Commit waits until --take theirs resolves it, then is the Merge Commit", async () => {
    const { reworkHead, mainHead } = await bothRename();

    const updated = one<{
      commit: unknown;
      merging: string;
      conflicts: Conflict[];
    }>(ok(await update("rework")).stdout);
    expect(updated.commit).toBeNull();
    expect(updated.merging).toBe(mainHead.id);
    expect(updated.conflicts).toMatchObject([
      {
        rule: "field",
        kind: "video",
        field: "title",
        ours: "ours.mp4",
        theirs: "theirs.mp4",
        resolution: null,
      },
    ]);
    expect(await videoTitle("rework")).toEqual(["ours.mp4"]);

    const [conflict] = await list("rework");
    if (conflict === undefined) throw new Error("no Conflict listed");

    const refused = await commit("Merge main", "rework");
    expect(refused.exitCode).toBe(3);
    expect(refused.stderr).toContain("UnresolvedConflictsError");

    const again = await update("rework");
    expect(again.exitCode).toBe(3);
    expect(again.stderr).toContain(`"reason":"pending-merge"`);

    const resolved = one<Conflict>(
      ok(await resolve("rework", conflict.id, "--take", "theirs")).stdout
    );
    expect(resolved).toMatchObject({ resolution: "theirs" });
    expect(await videoTitle("rework")).toEqual(["theirs.mp4"]);
    expect(await videoTitle("main")).toEqual(["theirs.mp4"]);

    const twice = await resolve("rework", conflict.id, "--take", "ours");
    expect(twice.exitCode).toBe(3);
    expect(twice.stderr).toContain("already resolved");

    const merge = await committed("Merge main", "rework");
    const got = one<{ parents: string[] }>(
      ok(await cvm(["commit", "get", merge.id])).stdout
    );
    expect(got.parents).toEqual([reworkHead.id, mainHead.id]);
    const status = one<{ mergeBase: string; mainMoved: boolean }>(
      ok(
        await cvm([...on("rework"), "branch", "status", "--course", s.courseId])
      ).stdout
    );
    expect(status).toMatchObject({ mergeBase: mainHead.id, mainMoved: false });
    expect(await list("rework")).toEqual([]);

    const edits = await testDb
      .select()
      .from(schema.edits)
      .where(
        and(
          eq(schema.edits.entityKind, "conflict"),
          eq(schema.edits.action, "resolve")
        )
      );
    expect(edits).toMatchObject([
      { entityLineage: conflict.id, branch: "rework", courseId: s.courseId },
    ]);
  });

  it("writes a value of your own with --value, refusing one that is not JSON", async () => {
    await bothRename();
    ok(await update("rework"));
    const [conflict] = await list("rework");
    if (conflict === undefined) throw new Error("no Conflict listed");

    const bad = await resolve("rework", conflict.id, "--value", "not json");
    expect(bad.exitCode).toBe(3);

    const edited = one<Conflict>(
      ok(await resolve("rework", conflict.id, "--value", '"both.mp4"')).stdout
    );
    expect(edited).toMatchObject({ resolution: "edited" });
    expect(await videoTitle("rework")).toEqual(["both.mp4"]);
  });

  it("refuses on main and for a Conflict the Branch doesn't have", async () => {
    await bothRename();
    ok(await update("rework"));
    const onMain = await cvm([
      "conflict",
      "resolve",
      "--course",
      s.courseId,
      "--take",
      "ours",
      "cf_nope",
    ]);
    expect(onMain.exitCode).toBe(3);
    const unknown = await resolve("rework", "cf_nope", "--take", "ours");
    expect(unknown.exitCode).toBe(3);
    expect(unknown.stderr).toContain("ConflictRefusedError");
  });
});
