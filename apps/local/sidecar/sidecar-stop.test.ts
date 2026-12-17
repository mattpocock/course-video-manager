import { ActingUser } from "@cvm/core/services/acting-user";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { afterEach, beforeAll, beforeEach } from "vitest";
import { Deferred, Effect, Fiber, Layer, Logger } from "effect";
import {
  JobOperationsService,
  type Job,
} from "@cvm/core/services/db-job-operations.server";
import { DrizzleService } from "@cvm/core/services/drizzle-service.server";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { enqueueJob, type JobKindRegistry } from "./job-kinds";
import { noopJobKind } from "./kinds/noop";
import { makeJsonLogger } from "./json-logger";
import { runSidecar, type SidecarTiming } from "./sidecar";
import { serveSidecarSocket } from "./socket";
const JOB_KINDS = { noop: noopJobKind } as const;

let testDb: TestDb;
let dir: string;
let logDir: string;
let stdout: string[];

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cvm-sidecar-"));
  logDir = path.join(dir, "jobs");
  fs.mkdirSync(logDir);
  stdout = [];
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const realJobOperations = () =>
  JobOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );

const claimRepliesAfter = (replyDelayMs: number) =>
  Layer.effect(
    JobOperationsService,
    Effect.map(JobOperationsService, (ops) =>
      JobOperationsService.make({
        ...ops,
        claimNextJob: (input) =>
          ops
            .claimNextJob(input)
            .pipe(
              Effect.tap((job) =>
                job ? Effect.sleep(replyDelayMs) : Effect.void
              )
            ),
      })
    )
  ).pipe(Layer.provide(realJobOperations()));

const layer = (claimReplyDelayMs = 0) =>
  Layer.mergeAll(
    ActingUser.test,
    claimReplyDelayMs > 0
      ? claimRepliesAfter(claimReplyDelayMs)
      : realJobOperations(),
    Logger.replace(
      Logger.defaultLogger,
      makeJsonLogger({ logDir, write: (text) => stdout.push(text) })
    )
  );

const TIMING: SidecarTiming = {
  leaseMs: 2_000,
  outageToleranceMs: 1_000,
  leaseRenewMs: 500,
  jobLeaseMs: 2_000,
  jobHeartbeatMs: 500,
  pollMs: 50,
  recoverEveryMs: 1_000,
  lapseWaitMs: 200,
  postCheckTimeoutMs: 1_000,
};
const startSidecar = (
  registry: JobKindRegistry<never>,
  name = "first",
  timing: SidecarTiming = TIMING
) =>
  Effect.gen(function* () {
    const stop = yield* Deferred.make<string>();
    const socket = path.join(dir, `${name}.sock`);
    const serving = yield* Deferred.make<void>();
    const fiber = yield* Effect.fork(
      runSidecar({
        identity: {
          holder: `${name}-holder`,
          pid: process.pid,
          hostname: "test",
          checkout: `/checkouts/${name}`,
          gitSha: "abc1234",
          socket,
        },
        registry,
        timing,
        stop,
        serve: (handle) =>
          serveSidecarSocket({ socket, handle, registry, logDir }).pipe(
            Effect.zipRight(Deferred.succeed(serving, undefined))
          ),
      })
    );
    yield* Effect.raceFirst(
      Deferred.await(serving),
      Fiber.join(fiber).pipe(Effect.asVoid)
    );
    return { stop, fiber, socket };
  });

const waitForJob = (id: string, done: (job: Job) => boolean) =>
  Effect.gen(function* () {
    const ops = yield* JobOperationsService;
    for (let i = 0; i < 200; i++) {
      const job = yield* ops.getJob(id);
      if (job && done(job)) return job;
      yield* Effect.sleep(25);
    }
    return yield* Effect.dieMessage(
      `job ${id} never reached the expected state`
    );
  });

const enqueue = (
  registry: JobKindRegistry<never>,
  kind: string,
  params: unknown,
  title = kind
) =>
  enqueueJob({
    id: null,
    kind,
    title,
    params,
    dependsOn: null,
    subject: null,
    attemptsSpent: 0,
    registry,
  });

describe("a sidecar stopped on purpose", () => {
  it.live(
    "puts a Job it was running back in the queue at the same attempt when it is stopped on purpose",
    () =>
      Effect.gen(function* () {
        const { stop, fiber } = yield* startSidecar(JOB_KINDS);
        const job = yield* enqueue(JOB_KINDS, "noop", { durationMs: 60_000 });
        yield* waitForJob(job.id, (j) => j.status === "running");

        yield* Deferred.succeed(stop, "SIGTERM");
        yield* Fiber.join(fiber);

        const ops = yield* JobOperationsService;
        expect(yield* ops.getJob(job.id)).toMatchObject({
          status: "queued",
          attempt: 1,
        });
        const events = yield* ops.listJobEvents(job.id);
        expect(events.at(-1)).toMatchObject({
          type: "requeued",
          data: { attempt: 1 },
        });
        const next = yield* startSidecar(JOB_KINDS, "second");
        yield* waitForJob(job.id, (j) => j.status === "running");
        yield* Deferred.succeed(next.stop, "test over");
        yield* Fiber.join(next.fiber);
        expect(yield* ops.getJob(job.id)).toMatchObject({ attempt: 1 });
      }).pipe(Effect.provide(layer()))
  );

  it.live(
    "puts a Job back in the queue when the stop lands while its claim's reply is still on the way",
    () =>
      Effect.gen(function* () {
        const { stop, fiber } = yield* startSidecar(JOB_KINDS);
        const job = yield* enqueue(JOB_KINDS, "noop", { durationMs: 60_000 });
        yield* waitForJob(job.id, (j) => j.status === "running");

        yield* Deferred.succeed(stop, "SIGTERM");
        yield* Fiber.join(fiber);

        const ops = yield* JobOperationsService;
        expect(yield* ops.getJob(job.id)).toMatchObject({
          status: "queued",
          attempt: 1,
        });
      }).pipe(Effect.provide(layer(300)))
  );
});
