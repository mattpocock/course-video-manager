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
  commitToMain,
} from "./cli-write-test-harness";

let testDb: TestDb;
let cvm: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let s: WriteSeed;

const personTokenForMatt = async () => {
  const token = generateApiToken();
  await testDb.insert(schema.apiTokens).values({
    id: token.id,
    tokenHash: token.tokenHash,
    name: "token for matt",
    expiresAt: toDate(nowMs() + 60 * 60 * 1000),
    ownerId: "user_matt",
  });
  return token.secret;
};

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedWrite(testDb);
  cvm = makeRun(buildWriteLayer(testDb, { token: await personTokenForMatt() }));
});

const ok = (result: RunResult) => {
  expect(result.exitCode, result.stderr).toBe(0);
  return result;
};

type VideoOut = { free: boolean; rev: number };

const freeOnBranchByLineage = async (branch: string) => {
  const { lineageId } = one<{ lineageId: string }>(
    ok(await cvm(["video", "get", s.lessonVideoId])).stdout
  );
  return one<VideoOut>(
    ok(await cvm(["--branch", branch, "video", "get", lineageId])).stdout
  ).free;
};

describe("video update --free (a Free Video)", () => {
  it("marks a Video free and back, each write an Edit that bumps its Rev", async () => {
    const before = one<VideoOut>(
      ok(await cvm(["video", "get", s.lessonVideoId])).stdout
    );
    expect(before.free).toBe(false);

    const marked = one<VideoOut>(
      ok(await cvm(["video", "update", "--free", "on", s.lessonVideoId])).stdout
    );
    expect(marked.free).toBe(true);
    expect(marked.rev).toBe(before.rev + 1);
    expect(
      one<VideoOut>(ok(await cvm(["video", "get", s.lessonVideoId])).stdout)
        .free
    ).toBe(true);

    const unmarked = one<VideoOut>(
      ok(await cvm(["video", "update", "--free", "off", s.lessonVideoId]))
        .stdout
    );
    expect(unmarked.free).toBe(false);

    const edits = ndjson(
      ok(await cvm(["edit-log", "--course", s.courseId])).stdout
    );
    expect(edits).toMatchObject([
      { kind: "video", action: "update" },
      { kind: "video", action: "update" },
    ]);
  });

  it("refuses a value other than on or off, writing nothing", async () => {
    const refused = await cvm([
      "video",
      "update",
      "--free",
      "yes",
      s.lessonVideoId,
    ]);

    expect(refused.exitCode).toBe(3);
    expect(refused.stdout).toBe("");
    expect(
      one<VideoOut>(ok(await cvm(["video", "get", s.lessonVideoId])).stdout)
        .free
    ).toBe(false);
  });

  it("is a field of the Course tree: a Branch's Commit carries it, its Change Request diffs it, and merging lands it on main", async () => {
    await commitToMain(cvm, testDb, s.courseId, "v1");
    ok(await cvm(["branch", "create", "--course", s.courseId, "free-intro"]));
    ok(
      await cvm([
        "--branch",
        "free-intro",
        "video",
        "update",
        "--free",
        "on",
        s.lessonVideoId,
      ])
    );
    ok(
      await cvm([
        "--branch",
        "free-intro",
        "course",
        "commit",
        "--message",
        "Give the intro away",
        s.courseId,
      ])
    );
    const cr = one<{ id: string }>(
      ok(
        await cvm([
          "--branch",
          "free-intro",
          "change-request",
          "open",
          "--course",
          s.courseId,
          "--title",
          "Give the intro away",
        ])
      ).stdout
    );

    const diff = one<{ changes: unknown[] }>(
      ok(await cvm(["change-request", "diff", cr.id])).stdout
    );
    expect(diff.changes).toMatchObject([
      { entity: "video", change: "changed", fields: ["free"] },
    ]);
    expect(await freeOnBranchByLineage("main")).toBe(false);

    ok(await cvm(["change-request", "merge", cr.id]));
    expect(await freeOnBranchByLineage("main")).toBe(true);
  });
});
