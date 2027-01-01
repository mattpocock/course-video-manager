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
let s: WriteSeed;
let cvm: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let cvmOnNoBranch: (argv: ReadonlyArray<string>) => Promise<RunResult>;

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
  cvmOnNoBranch = makeRun(buildWriteLayer(testDb, { token: token.secret }), {
    branch: null,
  });
});

const ok = (result: RunResult) => {
  expect(result.exitCode, result.stderr).toBe(0);
  return result;
};

interface Status {
  name: string;
  uncommittedChanges: number;
  commitsAhead: number;
  mainMoved: boolean;
  uncommitted: Array<{ entity: string; change: string; fields?: string[] }>;
}

const status = async (branch: string) =>
  one<Status>(
    ok(
      await cvm([
        "--branch",
        branch,
        "branch",
        "status",
        "--course",
        s.courseId,
      ])
    ).stdout
  );

const renameVideo = async (title: string, branch?: string) =>
  ok(
    await cvm([
      ...(branch === undefined ? [] : ["--branch", branch]),
      "video",
      "update",
      "--name",
      title,
      s.lessonVideoId,
    ])
  );

const commit = async (name: string, branch?: string) =>
  branch === undefined
    ? commitToMain(cvm, testDb, s.courseId, name)
    : ok(
        await cvm([
          "--branch",
          branch,
          "course",
          "commit",
          "--message",
          name,
          s.courseId,
        ])
      );

describe("cvm branch status", () => {
  it("counts uncommitted changes, Commits ahead and whether main moved", async () => {
    await commit("v1");
    ok(await cvm(["branch", "create", "--course", s.courseId, "rework"]));
    expect(await status("rework")).toMatchObject({
      name: "rework",
      uncommittedChanges: 0,
      commitsAhead: 0,
      mainMoved: false,
    });

    await renameVideo("renamed.mp4", "rework");
    const edited = await status("rework");
    expect(edited.uncommittedChanges).toBe(1);
    expect(edited.uncommitted).toEqual([
      expect.objectContaining({
        entity: "video",
        change: "changed",
        fields: ["title"],
      }),
    ]);

    await renameVideo("intro.mp4", "rework");
    expect((await status("rework")).uncommittedChanges).toBe(0);

    await renameVideo("renamed.mp4", "rework");
    await commit("Rename the intro", "rework");
    expect(await status("rework")).toMatchObject({
      uncommittedChanges: 0,
      commitsAhead: 1,
      mainMoved: false,
    });

    await renameVideo("main-moved.mp4");
    await commit("v2");
    expect(await status("rework")).toMatchObject({
      uncommittedChanges: 0,
      commitsAhead: 1,
      mainMoved: true,
    });
    expect(await status("main")).toMatchObject({
      name: "main",
      uncommittedChanges: 0,
      commitsAhead: 0,
      mainMoved: false,
    });
  });

  it("reads main without --branch, and refuses an unknown Branch", async () => {
    await commit("v1");
    await renameVideo("renamed.mp4");
    const onMain = one<Status>(
      ok(await cvmOnNoBranch(["branch", "status", "--course", s.courseId]))
        .stdout
    );
    expect(onMain).toMatchObject({ name: "main", uncommittedChanges: 0 });

    const refused = await cvm([
      "--branch",
      "nope",
      "branch",
      "status",
      "--course",
      s.courseId,
    ]);
    expect(refused.exitCode).toBe(3);
  });
});

describe("cvm branch diff", () => {
  it("prints the Branch head's changes against main's head as NDJSON", async () => {
    await commit("v1");
    ok(await cvm(["branch", "create", "--course", s.courseId, "rework"]));
    const diff = async () =>
      ndjson(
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
    expect(await diff()).toEqual([]);

    await renameVideo("renamed.mp4", "rework");
    expect(await diff()).toEqual([]);

    await commit("Rename the intro", "rework");
    expect(await diff()).toEqual([
      expect.objectContaining({
        entity: "video",
        lineageId: s.lessonVideoLineageId,
        label: "renamed.mp4",
        change: "changed",
        fields: ["title"],
      }),
    ]);
  });
});
