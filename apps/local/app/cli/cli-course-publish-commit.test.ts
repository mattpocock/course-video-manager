import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import * as schema from "@/db/schema";
import { Effect, Layer } from "effect";
import { DrizzleService } from "@/services/drizzle-service.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { ActingUser } from "@cvm/core/services/acting-user";
import { makeTestCliOutput } from "./output";
import { renderToExitCode } from "./render";
import { toDate } from "@/packages/clock";
import {
  buildReadLayer,
  makeReadRun,
  seedRead,
  type ReadSeed,
  type RunResult,
} from "./cli-read-test-harness";
import { planPublish, PUBLISH_HELP } from "./commands/course-publish";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
  run = makeReadRun(buildReadLayer(testDb));
});

let s: ReadSeed;
beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedRead(testDb);
});

const parseJson = (text: string): unknown => JSON.parse(text);

const plan = async (courseId: string, commitId: string) => {
  const out = makeTestCliOutput();
  const dbLayer = Layer.mergeAll(
    CourseOperationsService.Default,
    CommitOperationsService.Default,
    BranchOperationsService.Default
  ).pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb))),
    Layer.merge(ActingUser.test)
  );
  let planned: unknown = null;
  const exitCode = await Effect.runPromise(
    renderToExitCode(
      planPublish(courseId, { commitId }).pipe(
        Effect.tap((result) =>
          Effect.sync(() => {
            planned = result.release;
          })
        ),
        Effect.provide(dbLayer)
      )
    ).pipe(Effect.provide(out.layer))
  );
  const stderr = out.stderr();
  return {
    exitCode,
    planned,
    error: stderr === "" ? null : parseJson(stderr),
  };
};

const insertCommit = async (courseId: string, name: string, at: string) => {
  const [row] = await testDb
    .insert(schema.commits)
    .values({
      repoId: courseId,
      name,
      description: `${name} notes`,
      commitState: "committed",
      createdAt: toDate(at),
    })
    .returning();
  if (row === undefined) throw new Error("the Commit row was not inserted");
  return row;
};

const insertCommitOnBranch = async (
  courseId: string,
  name: string,
  at: string
) => {
  const [branch] = await testDb
    .insert(schema.branches)
    .values({ courseId, name: "feature" })
    .returning();
  if (branch === undefined) throw new Error("the Branch row was not inserted");
  const [row] = await testDb
    .insert(schema.commits)
    .values({
      repoId: courseId,
      branchId: branch.id,
      name,
      description: `${name} notes`,
      commitState: "committed",
      createdAt: toDate(at),
    })
    .returning();
  if (row === undefined) throw new Error("the Commit row was not inserted");
  return row;
};

describe("cvm course publish --commit", () => {
  it("plans the Publish under the first line of the Commit Message, the rest as its description", async () => {
    const [head] = await testDb
      .insert(schema.commits)
      .values({
        repoId: s.courseAId,
        name: "not-the-message",
        description: "",
        message: "v2.0.0\n\nSection 4 refilmed\nand retitled",
        commitState: "committed",
        createdAt: toDate("2030-01-01T00:00:00Z"),
      })
      .returning();
    if (head === undefined) throw new Error("the Commit row was not inserted");

    const result = await plan(s.courseAId, head.id);

    expect(result.planned).toEqual({
      commitId: head.id,
      name: "v2.0.0",
      description: "Section 4 refilmed\nand retitled",
    });
  });

  it("plans the head Commit's Publish under the Commit's own name", async () => {
    const result = await plan(s.courseAId, s.publishedCommitId);

    expect(result).toEqual({
      exitCode: 0,
      error: null,
      planned: {
        commitId: s.publishedCommitId,
        name: "v1.0.0",
        description: "first publish",
      },
    });
  });

  it("takes the head Commit's short id, planning it under its full id", async () => {
    const result = await plan(s.courseAId, s.publishedCommitId.slice(0, 7));

    expect(result).toMatchObject({
      exitCode: 0,
      error: null,
      planned: { commitId: s.publishedCommitId, name: "v1.0.0" },
    });
  });

  it("refuses a Commit that is no longer the head, exit 3", async () => {
    const head = await insertCommit(
      s.courseAId,
      "v1.1.0",
      "2022-01-01T00:00:00Z"
    );

    const result = await plan(s.courseAId, s.publishedCommitId);

    expect(result.exitCode).toBe(3);
    expect(result.planned).toBeNull();
    expect(result.error).toMatchObject({
      _tag: "NotHeadCommitError",
      reason: "older-commit",
      commitId: s.publishedCommitId,
      headCommitId: head.id,
    });
  });

  it("plans main's head even when another Branch holds a newer Commit", async () => {
    await insertCommitOnBranch(s.courseAId, "v9.9.9", "2030-01-01T00:00:00Z");

    const result = await plan(s.courseAId, s.publishedCommitId);

    expect(result).toEqual({
      exitCode: 0,
      error: null,
      planned: {
        commitId: s.publishedCommitId,
        name: "v1.0.0",
        description: "first publish",
      },
    });
  });

  it("refuses the Draft, exit 3", async () => {
    const result = await plan(s.courseAId, s.draftId);

    expect(result.exitCode).toBe(3);
    expect(result.error).toMatchObject({
      _tag: "NotHeadCommitError",
      reason: "draft",
    });
  });

  it("refuses another Course's Commit, exit 3", async () => {
    const other = await insertCommit(
      s.courseBArchivedId,
      "v9.0.0",
      "2025-01-01T00:00:00Z"
    );

    const result = await plan(s.courseAId, other.id);

    expect(result.exitCode).toBe(3);
    expect(result.error).toMatchObject({
      _tag: "NotHeadCommitError",
      reason: "other-course",
    });
  });

  it("an unknown Commit id is NotFoundError, exit 2", async () => {
    const result = await plan(s.courseAId, "no-such-commit");

    expect(result.exitCode).toBe(2);
    expect(result.error).toMatchObject({ _tag: "NotFoundError" });
  });

  it("refuses --name or --description beside --commit, exit 3", async () => {
    const res = await run([
      "course",
      "publish",
      "--commit",
      s.publishedCommitId,
      "--name",
      "v2.0.0",
      s.courseAId,
    ]);

    expect(res.exitCode).toBe(3);
    expect(parseJson(res.stderr)).toMatchObject({ _tag: "ParseError" });
  });

  it("the help documents --commit (head only) and the Commit and Publish default", () => {
    expect(PUBLISH_HELP).toContain("--commit <commitId>");
    expect(PUBLISH_HELP).toMatch(/head Commit/);
    expect(PUBLISH_HELP).toMatch(/NotHeadCommitError/);
    expect(PUBLISH_HELP).toMatch(/Without --commit/);
  });
});
