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
import { VersionOperationsService } from "@/services/db-version-operations.server";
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
    VersionOperationsService.Default
  ).pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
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
    .insert(schema.courseVersions)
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

describe("cvm course publish --commit", () => {
  it("plans the head Commit's Publish under the Commit's own name", async () => {
    const result = await plan(s.courseAId, s.publishedVersionId);

    expect(result).toEqual({
      exitCode: 0,
      error: null,
      planned: {
        commitId: s.publishedVersionId,
        name: "v1.0.0",
        description: "first publish",
      },
    });
  });

  it("refuses a Commit that is no longer the head, exit 3", async () => {
    const head = await insertCommit(
      s.courseAId,
      "v1.1.0",
      "2022-01-01T00:00:00Z"
    );

    const result = await plan(s.courseAId, s.publishedVersionId);

    expect(result.exitCode).toBe(3);
    expect(result.planned).toBeNull();
    expect(result.error).toMatchObject({
      _tag: "NotHeadCommitError",
      reason: "older-commit",
      commitId: s.publishedVersionId,
      headCommitId: head.id,
    });
  });

  it("refuses the Draft, exit 3", async () => {
    const result = await plan(s.courseAId, s.draftVersionId);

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
      s.publishedVersionId,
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
