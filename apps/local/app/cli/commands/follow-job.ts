import path from "node:path";
import { Duration, Effect, Option, Schema } from "effect";
import {
  JobOperationsService,
  type Job,
  type JobEvent,
} from "@cvm/core/services/db-job-operations.server";
import { installLocationRepoRoot } from "@/packages/env";
import { nowMs } from "@/packages/clock";

export const jobLogPath = (jobId: string): string =>
  path.join(
    installLocationRepoRoot() ?? path.resolve(),
    ".data",
    "logs",
    "jobs",
    `${jobId}.jsonl`
  );

export interface RecordedJobError {
  readonly tag: string | null;
  readonly message: string | undefined;
}

const RecordedJobErrorSchema = Schema.NullOr(
  Schema.Struct({
    tag: Schema.optional(Schema.NullOr(Schema.String)),
    message: Schema.optional(Schema.String),
  })
);

const readRecordedError = (jobId: string, recorded: unknown) =>
  Schema.decodeUnknown(RecordedJobErrorSchema)(recorded).pipe(
    Effect.map((error): RecordedJobError => ({
      tag: error?.tag ?? null,
      message: error?.message,
    })),
    Effect.catchAll((parseError) =>
      Effect.logWarning(`the Job ${jobId}'s recorded error is unreadable`, {
        error: recorded,
        parseError: parseError.message,
      }).pipe(Effect.as<RecordedJobError>({ tag: null, message: undefined }))
    )
  );

export type JobLostReason = "missing" | "no-result";

export interface FollowJobInput<A, I, EF, EI, EC, EL, EN, ET, RN> {
  readonly jobId: string;
  readonly pollMs: number;
  readonly result: {
    readonly event: string;
    readonly schema: Schema.Schema<A, I>;
  };
  readonly onNoResult?: (job: Job) => Effect.Effect<A, EN, RN>;
  readonly failed: (
    recorded: RecordedJobError,
    context: { readonly job: Job; readonly events: readonly JobEvent[] }
  ) => EF;
  readonly interrupted: (job: Job) => EI;
  readonly cancelled?: (job: Job) => EC;
  readonly lost: (reason: JobLostReason, jobId: string) => EL;
  readonly timeout?: { readonly ms: number; readonly error: () => ET };
  readonly onWaiting?: (job: Job) => Effect.Effect<void>;
  readonly onEvent?: (event: JobEvent) => Effect.Effect<void>;
}

export const followJob = <
  A,
  I,
  EF,
  EI,
  EC = EI,
  EL = never,
  EN = never,
  ET = never,
  RN = never,
>(
  input: FollowJobInput<A, I, EF, EI, EC, EL, EN, ET, RN>
) => {
  const decodeResult = Schema.decodeUnknownOption(input.result.schema);
  const loop = Effect.gen(function* () {
    const ops = yield* JobOperationsService;
    let lastEventId = 0;
    let warnedNoSidecar = false;
    while (true) {
      const job = yield* ops.getJob(input.jobId);
      let events: readonly JobEvent[] | null = null;
      if (input.onEvent) {
        events = yield* ops.listJobEvents(input.jobId);
        for (const event of events) {
          if (event.id <= lastEventId) continue;
          lastEventId = event.id;
          yield* input.onEvent(event);
        }
      }
      if (!job) return yield* Effect.fail(input.lost("missing", input.jobId));
      const eventsOf = (settled: Job) =>
        events === null
          ? ops.listJobEvents(settled.id)
          : Effect.succeed(events);
      switch (job.status) {
        case "succeeded": {
          const all = yield* eventsOf(job);
          const decoded = Option.flatMap(
            Option.fromNullable(
              all.findLast((e) => e.type === input.result.event)
            ),
            (event) => decodeResult(event.data)
          );
          if (Option.isSome(decoded)) return decoded.value;
          if (input.onNoResult) return yield* input.onNoResult(job);
          return yield* Effect.fail(input.lost("no-result", job.id));
        }
        case "failed": {
          const recorded = yield* readRecordedError(job.id, job.error);
          const all = yield* eventsOf(job);
          return yield* Effect.fail(
            input.failed(recorded, { job, events: all })
          );
        }
        case "interrupted":
          return yield* Effect.fail(input.interrupted(job));
        case "cancelled":
          return yield* Effect.fail(
            input.cancelled ? input.cancelled(job) : input.interrupted(job)
          );
        case "queued": {
          if (!warnedNoSidecar && input.onWaiting) {
            const lease = yield* ops.getSidecarLease();
            if (!lease || lease.leaseUntil.getTime() < nowMs()) {
              warnedNoSidecar = true;
              yield* input.onWaiting(job);
            }
          }
          break;
        }
        case "running":
          break;
      }
      yield* Effect.sleep(input.pollMs);
    }
  }).pipe(Effect.withSpan("followJob"));
  const timeout = input.timeout;
  return timeout
    ? loop.pipe(
        Effect.timeoutFail({
          duration: Duration.millis(timeout.ms),
          onTimeout: timeout.error,
        })
      )
    : loop;
};
