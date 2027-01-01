import { ActingUser } from "@cvm/core/services/acting-user";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { Deferred, Effect, Fiber, Layer, Logger, LogLevel } from "effect";
import { NodeContext } from "@effect/platform-node";
import os from "node:os";
import nodePath from "node:path";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "@/test-utils/test-db";
import * as schema from "@/db/schema";
import { SidecarContextTest } from "@/services/sidecar-context";
import { DrizzleService } from "@/services/drizzle-service.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";
import { JobOperationsService } from "@cvm/core/services/db-job-operations.server";
import { runSidecar } from "../../sidecar/sidecar";
import { duplicateCourseJobKind } from "../../sidecar/kinds/duplicate-course";
import { LOCAL_MACHINE_ENV_KEY } from "./env";
import {
  buildWriteLayer,
  makeRun,
  one,
  type RunResult,
} from "./cli-write-test-harness";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let jobsLayer: Layer.Layer<JobOperationsService | ActingUser>;
let stopSidecar: Deferred.Deferred<string>;
let sidecarFiber: Fiber.RuntimeFiber<unknown, unknown>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  const drizzle = Layer.succeed(DrizzleService, DrizzleService.make(testDb));
  jobsLayer = JobOperationsService.Default.pipe(
    Layer.provide(drizzle),
    Layer.merge(ActingUser.test)
  );
  run = makeRun(
    Layer.mergeAll(buildWriteLayer(testDb), jobsLayer) satisfies ReturnType<
      typeof buildWriteLayer
    >,
    { branch: null }
  );
  vi.stubEnv(LOCAL_MACHINE_ENV_KEY, "true");

  stopSidecar = Effect.runSync(Deferred.make<string>());
  sidecarFiber = Effect.runFork(
    runSidecar({
      identity: {
        holder: "course-duplicate-test",
        pid: process.pid,
        hostname: "test",
        checkout: "/checkouts/course-duplicate",
        gitSha: "abc1234",
        socket: nodePath.join(os.tmpdir(), "cvm-course-duplicate-test.sock"),
      },
      registry: { "duplicate-course": duplicateCourseJobKind },
      timing: {
        leaseMs: 5_000,
        outageToleranceMs: 10_000,
        leaseRenewMs: 1_000,
        jobLeaseMs: 5_000,
        jobHeartbeatMs: 1_000,
        pollMs: 20,
        recoverEveryMs: 1_000,
        lapseWaitMs: 200,
        postCheckTimeoutMs: 1_000,
      },
      stop: stopSidecar,
      serve: () => Effect.void,
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          jobsLayer,
          Layer.mergeAll(
            CourseOperationsService.Default,
            ClipMockupOperationsService.Default
          ).pipe(Layer.provide(drizzle)),
          NodeContext.layer,
          SidecarContextTest
        )
      ),
      Logger.withMinimumLogLevel(LogLevel.None)
    )
  );
});

afterAll(async () => {
  await Effect.runPromise(
    Deferred.succeed(stopSidecar, "test over").pipe(
      Effect.zipRight(Fiber.join(sidecarFiber))
    )
  );
  vi.unstubAllEnvs();
});

const onlyRow = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected a row");
  return row;
};

const courseWithNoCommit = async (name: string, sectionTitle?: string) => {
  const course = onlyRow(
    await testDb.insert(schema.courses).values({ name }).returning()
  );
  if (sectionTitle !== undefined) {
    const draft = onlyRow(
      await testDb
        .insert(schema.commits)
        .values({ repoId: course.id, name: "draft" })
        .returning()
    );
    await testDb
      .insert(schema.sections)
      .values({ commitId: draft.id, title: sectionTitle, order: 1 });
  }
  return course.id;
};

const draftSectionsOf = async (courseId: string) =>
  (
    await testDb
      .select({ title: schema.sections.title })
      .from(schema.sections)
      .innerJoin(
        schema.commits,
        eq(schema.commits.id, schema.sections.commitId)
      )
      .where(
        and(
          eq(schema.commits.repoId, courseId),
          eq(schema.commits.commitState, "draft")
        )
      )
  ).map((r) => r.title);

describe("cvm course duplicate", () => {
  it("copies the draft Branch of a Course with no Commit, with no --branch", async () => {
    const source = await courseWithNoCommit("Source A", "01-from-draft");

    const r = await run(["course", "duplicate", "--name", "Copy A", source]);

    expect(r.stderr).toBe("");
    expect(r.exitCode).toBe(0);
    const copy = one<{ courseId: string }>(r.stdout);
    expect(copy).toMatchObject({
      name: "Copy A",
      copiedFrom: { branch: "draft" },
      videos: 0,
    });
    expect(await draftSectionsOf(copy.courseId)).toEqual(["01-from-draft"]);
  });

  it("copies the Branch --branch names", async () => {
    const source = await courseWithNoCommit("Source B", "01-from-draft");

    const r = await run([
      "--branch",
      "draft",
      "course",
      "duplicate",
      "--name",
      "Copy B",
      source,
    ]);

    expect(r.exitCode).toBe(0);
    expect(one(r.stdout)).toMatchObject({ copiedFrom: { branch: "draft" } });
  });

  it("makes an empty Course from a Course with nothing to copy, and says so", async () => {
    const source = await courseWithNoCommit("Source C");

    const r = await run(["course", "duplicate", "--name", "Copy C", source]);

    expect(r.exitCode).toBe(0);
    const copy = one<{ courseId: string }>(r.stdout);
    expect(copy).toMatchObject({ name: "Copy C", copiedFrom: null });
    expect(await draftSectionsOf(copy.courseId)).toEqual([]);
  });

  it("refuses a name another Course holds (exit 3), and an unknown Course (exit 2)", async () => {
    const source = await courseWithNoCommit("Source D", "01-from-draft");
    await courseWithNoCommit("Taken D");

    const taken = await run([
      "course",
      "duplicate",
      "--name",
      "Taken D",
      source,
    ]);
    expect(taken.exitCode).toBe(3);
    expect(JSON.parse(taken.stderr.trim())).toMatchObject({
      message: "A course with this name already exists",
    });

    const missing = await run([
      "course",
      "duplicate",
      "--name",
      "Copy D",
      "00000000-0000-0000-0000-000000000000",
    ]);
    expect(missing.exitCode).toBe(2);
  });

  it("refuses a --branch the Course does not have (exit 3), naming its open Branches", async () => {
    const source = await courseWithNoCommit("Source E", "01-from-draft");

    const r = await run([
      "--branch",
      "nope",
      "course",
      "duplicate",
      "--name",
      "Copy E",
      source,
    ]);

    expect(r.exitCode).toBe(3);
    expect(r.stdout).toBe("");
    expect(JSON.parse(r.stderr.trim())).toMatchObject({
      failedWith: "BranchRefusedError",
    });
    expect(r.stderr).toContain("Open Branches: main, draft");
  });
});
