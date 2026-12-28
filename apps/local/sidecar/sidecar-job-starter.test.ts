import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { afterEach, beforeAll, beforeEach } from "vitest";
import { Deferred, Effect, Fiber, Layer, Logger, Schema } from "effect";
import { eq } from "drizzle-orm";
import * as schema from "@cvm/core/db/schema";
import { ActingUser, type User } from "@cvm/core/services/acting-user";
import { JobOperationsService } from "@cvm/core/services/db-job-operations.server";
import { DrizzleService } from "@cvm/core/services/drizzle-service.server";
import { recordEdit } from "@cvm/core/services/edit-log.server";
import {
  LEGACY_AGENT_USER_ID,
  LEGACY_AGENT_USER_NAME,
  MATT_USER_ID,
  MATT_USER_NAME,
} from "@cvm/core/features/users/backfilled-users";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { now } from "@/packages/clock";
import { defineJobKind } from "./job-kind";
import { enqueueJob } from "./job-specs";
import { makeJsonLogger } from "./json-logger";
import { noopJobKind } from "./kinds/noop";
import { runSidecar, type SidecarTiming } from "./sidecar";

const legacyAgent: User = {
  id: LEGACY_AGENT_USER_ID,
  name: LEGACY_AGENT_USER_NAME,
  displayName: "Legacy API Tokens",
  kind: "agent",
  owner: { id: MATT_USER_ID, name: MATT_USER_NAME },
  isAdmin: false,
};

let testDb: TestDb;
let db: ReturnType<typeof DrizzleService.make>;
let dir: string;

const editCommitJobKind = defineJobKind<
  { readonly commitId: string },
  { readonly commitId: string },
  ActingUser
>({
  lane: "default",
  maxAttempts: 1,
  params: Schema.Struct({ commitId: Schema.String }),
  run: (params, ctx) =>
    Effect.gen(function* () {
      yield* recordEdit(db, {
        kind: "commit",
        id: params.commitId,
        action: "update",
      });
      yield* ctx.enqueue({
        kind: "noop",
        title: "Child",
        params: { durationMs: 0, failAttempts: 0 },
        subject: null,
        attemptsSpent: 0,
        dependsOn: null,
      });
    }),
});

const registry = { "edit-commit": editCommitJobKind, noop: noopJobKind };

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  db = DrizzleService.make(testDb);
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cvm-sidecar-starter-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const layer = () =>
  Layer.mergeAll(
    ActingUser.test,
    JobOperationsService.Default.pipe(
      Layer.provide(Layer.succeed(DrizzleService, db))
    ),
    Logger.replace(
      Logger.defaultLogger,
      makeJsonLogger({ logDir: dir, write: () => {} })
    )
  );

const TIMING: SidecarTiming = {
  leaseMs: 2_000,
  outageToleranceMs: 4_000,
  leaseRenewMs: 500,
  jobLeaseMs: 2_000,
  jobHeartbeatMs: 500,
  pollMs: 20,
  recoverEveryMs: 1_000,
  lapseWaitMs: 200,
  postCheckTimeoutMs: 1_000,
};

const seedCommit = Effect.promise(async () => {
  const [course] = await testDb
    .insert(schema.courses)
    .values({ name: "Course", slug: "course" })
    .returning();
  if (!course) throw new Error("no course");
  const [commit] = await testDb
    .insert(schema.commits)
    .values({ repoId: course.id, name: "" })
    .returning();
  if (!commit) throw new Error("no commit");
  return commit.id;
});

const enqueueEdit = (commitId: string) =>
  enqueueJob({
    id: null,
    kind: "edit-commit",
    title: "Edit a Commit",
    params: { commitId },
    dependsOn: null,
    subject: null,
    attemptsSpent: 0,
    registry,
  });

const runUntilSettled = Effect.gen(function* () {
  const stop = yield* Deferred.make<string>();
  const fiber = yield* Effect.fork(
    runSidecar({
      identity: {
        holder: "starter-holder",
        pid: process.pid,
        hostname: "test",
        checkout: "/checkouts/starter",
        gitSha: "abc1234",
        socket: path.join(dir, "starter.sock"),
      },
      registry,
      timing: TIMING,
      stop,
      serve: () => Effect.void,
    })
  );
  for (let i = 0; i < 200; i++) {
    const jobs = yield* Effect.promise(() => testDb.query.jobs.findMany());
    if (
      jobs.length > 0 &&
      jobs.every((j) => j.status !== "queued" && j.status !== "running")
    ) {
      break;
    }
    yield* Effect.sleep(25);
  }
  yield* Deferred.succeed(stop, "test over");
  yield* Fiber.join(fiber);
  return yield* Effect.promise(() =>
    testDb.query.jobs.findMany({ orderBy: (j, { asc }) => asc(j.createdAt) })
  );
});

const editsOf = () =>
  Effect.promise(() =>
    testDb
      .select({
        userId: schema.edits.userId,
        jobId: schema.edits.jobId,
        action: schema.edits.action,
      })
      .from(schema.edits)
  );

describe("a Job runs as the User who started it", () => {
  it.live(
    "a Job started as matt/legacy writes Edits attributed to matt/legacy, carrying the Job id, and starts its Jobs as matt/legacy",
    () =>
      Effect.gen(function* () {
        const commitId = yield* seedCommit;
        const job = yield* enqueueEdit(commitId).pipe(
          Effect.provideService(ActingUser, legacyAgent)
        );
        expect(job.startedById).toBe(LEGACY_AGENT_USER_ID);

        const jobs = yield* runUntilSettled;

        expect(jobs.map((j) => [j.kind, j.status, j.startedById])).toEqual([
          ["edit-commit", "succeeded", LEGACY_AGENT_USER_ID],
          ["noop", "succeeded", LEGACY_AGENT_USER_ID],
        ]);
        expect(yield* editsOf()).toEqual([
          { userId: LEGACY_AGENT_USER_ID, jobId: job.id, action: "update" },
        ]);
      }).pipe(Effect.provide(layer()))
  );

  it.live(
    "a Job with no starter (an older writer's row) runs as the Sidecar's own Acting User",
    () =>
      Effect.gen(function* () {
        const commitId = yield* seedCommit;
        const job = yield* enqueueEdit(commitId).pipe(
          Effect.provideService(ActingUser, legacyAgent)
        );
        yield* Effect.promise(() =>
          testDb
            .update(schema.jobs)
            .set({ startedById: null })
            .where(eq(schema.jobs.id, job.id))
        );

        const jobs = yield* runUntilSettled;

        expect(jobs.map((j) => [j.kind, j.status, j.startedById])).toEqual([
          ["edit-commit", "succeeded", null],
          ["noop", "succeeded", ActingUser.testUser.id],
        ]);
        expect(yield* editsOf()).toEqual([
          { userId: ActingUser.testUser.id, jobId: job.id, action: "update" },
        ]);
      }).pipe(Effect.provide(layer()))
  );

  it.live(
    "a Job whose starter has been deactivated runs nothing and fails, naming them",
    () =>
      Effect.gen(function* () {
        const commitId = yield* seedCommit;
        const gone: User = {
          id: "user_t3010_gone",
          name: "gone",
          displayName: "Gone",
          kind: "person",
          owner: null,
          isAdmin: false,
        };
        yield* Effect.promise(() =>
          testDb
            .insert(schema.users)
            .values({
              id: gone.id,
              name: gone.name,
              displayName: gone.displayName,
              kind: gone.kind,
              deactivatedAt: now(),
            })
            .onConflictDoNothing()
        );
        yield* enqueueEdit(commitId).pipe(
          Effect.provideService(ActingUser, gone)
        );

        const jobs = yield* runUntilSettled;

        expect(jobs).toMatchObject([
          {
            kind: "edit-commit",
            status: "failed",
            error: { tag: "JobStarterDeactivatedError" },
          },
        ]);
        expect(yield* editsOf()).toEqual([]);
      }).pipe(Effect.provide(layer()))
  );
});
