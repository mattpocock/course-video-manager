import { describe, expect, it } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { JobOperationsService, type Job } from "./db-job-operations.server.js";
import { ActingUser } from "./acting-user.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  LEGACY_AGENT_USER_ID,
  LEGACY_AGENT_USER_NAME,
  MATT_USER_ID,
  MATT_USER_NAME,
} from "../features/users/backfilled-users.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";

let testDb: TestDb;
let testLayer: Layer.Layer<JobOperationsService | ActingUser>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
  testLayer = JobOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, testDb as any))
  ).pipe(Layer.merge(ActingUser.test));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const ID = "7f1c2a4e-1b7d-4c55-9a0e-5d2f8c3b6a10";

const enqueue = (
  overrides: Partial<{ id: string | null; kind: string; title: string }> = {}
) =>
  Effect.flatMap(JobOperationsService, (ops) =>
    ops.enqueueJob({
      id: overrides.id === undefined ? ID : overrides.id,
      kind: overrides.kind ?? "youtube",
      title: overrides.title ?? "Intro to Generics",
      lane: "posting",
      params: { videoId: "v1" },
      maxAttempts: 1,
      dependsOn: null,
      subject: { type: "video", id: "v1" },
    })
  );

describe("enqueueJob, named by the caller", () => {
  it.effect(
    "is idempotent on the id: a request sent again (its first answer lost) adds no second Job",
    () =>
      Effect.gen(function* () {
        const ops = yield* JobOperationsService;
        const first = yield* enqueue();
        // The browser never heard the answer, so it asks again.
        const again = yield* enqueue();

        expect(again.id).toBe(first.id);
        expect((yield* ops.getJob(ID))?.status).toBe("queued");
        const events = yield* ops.listJobEvents(ID);
        expect(events.map((e) => e.type)).toEqual(["queued"]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("answers with the Job as it is now, not as it was asked for", () =>
    Effect.gen(function* () {
      const ops = yield* JobOperationsService;
      yield* enqueue();
      const claimed = yield* ops.claimNextJob({
        lane: "posting",
        holder: "sidecar",
        leaseMs: 30_000,
      });
      expect(claimed?.id).toBe(ID);

      const again: Job = yield* enqueue();
      expect(again.status).toBe("running");
      expect(yield* ops.listJobEvents(ID)).toHaveLength(2);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses an id already taken by a different Job", () =>
    Effect.gen(function* () {
      yield* enqueue();
      const other = yield* Effect.flip(enqueue({ kind: "buffer" }));
      expect(other).toMatchObject({ _tag: "JobIdTakenError", jobId: ID });
    }).pipe(Effect.provide(testLayer))
  );
});

describe("enqueueJob, started by the Acting User", () => {
  it.effect(
    "records the Acting User as the Job's starter, not backfilled",
    () =>
      Effect.gen(function* () {
        const ops = yield* JobOperationsService;
        yield* enqueue().pipe(
          Effect.provideService(ActingUser, {
            ...ActingUser.mattUser,
            id: LEGACY_AGENT_USER_ID,
            name: LEGACY_AGENT_USER_NAME,
            kind: "agent",
            owner: { id: MATT_USER_ID, name: MATT_USER_NAME },
            isAdmin: false,
          })
        );
        const job = yield* ops.getJob(ID);
        expect(job).toMatchObject({
          startedById: LEGACY_AGENT_USER_ID,
          startedByBackfilled: false,
        });
        expect(yield* ops.findJobStarter(LEGACY_AGENT_USER_ID)).toMatchObject({
          name: LEGACY_AGENT_USER_NAME,
          owner: { id: MATT_USER_ID },
        });
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "a request that joins a live Job leaves that Job's starter as it was",
    () =>
      Effect.gen(function* () {
        const ops = yield* JobOperationsService;
        yield* enqueue();
        yield* enqueue().pipe(
          Effect.provideService(ActingUser, ActingUser.mattUser)
        );
        expect((yield* ops.getJob(ID))?.startedById).toBe(
          ActingUser.testUser.id
        );
      }).pipe(Effect.provide(testLayer))
  );
});
