import { Data, Effect } from "effect";
import { EXPORT_EVENTS, ExportedEvent } from "@/features/jobs/export-job";
import { ExportError } from "@/services/course-publish-errors";
import { followJob, type RecordedJobError } from "./follow-job";

export class ExportJobFailedError extends Data.TaggedError(
  "ExportJobFailedError"
)<{
  readonly jobId: string;
  readonly message: string;
  readonly failedWith: string | null;
}> {}

export class ExportInterruptedError extends Data.TaggedError(
  "ExportInterruptedError"
)<{ readonly jobId: string; readonly message: string }> {}

export class ExportCancelledError extends Data.TaggedError(
  "ExportCancelledError"
)<{ readonly jobId: string; readonly message: string }> {}

export class ExportLostError extends Data.TaggedError("ExportLostError")<{
  readonly jobId: string;
  readonly message: string;
}> {}

export class ExportWaitTimeoutError extends Data.TaggedError(
  "ExportWaitTimeoutError"
)<{
  readonly jobId: string;
  readonly log: string;
  readonly message: string;
}> {}

const rebuildFailure = (jobId: string, error: RecordedJobError) => {
  const message = error.message ?? "the Export failed";
  return error.tag === "ExportError"
    ? new ExportError({ message })
    : new ExportJobFailedError({
        jobId,
        message,
        failedWith: error.tag,
      });
};

export const waitForExport = (input: {
  readonly jobId: string;
  readonly log: string;
  readonly pollMs: number;
  readonly timeoutMs: number;
  readonly onWaiting: (line: Record<string, unknown>) => Effect.Effect<void>;
}) =>
  followJob({
    jobId: input.jobId,
    pollMs: input.pollMs,
    result: { event: EXPORT_EVENTS.exported, schema: ExportedEvent },
    failed: (recorded, { job }) => rebuildFailure(job.id, recorded),
    interrupted: (job) =>
      new ExportInterruptedError({
        jobId: job.id,
        message: `the Export Job ${job.id} was cut off (its Sidecar stopped). Run 'cvm video export' again.`,
      }),
    cancelled: (job) =>
      new ExportCancelledError({
        jobId: job.id,
        message: `the Export was cancelled (Job ${job.id}). Run 'cvm video export' again to start a new one.`,
      }),
    lost: (reason, jobId) =>
      new ExportLostError({
        jobId,
        message:
          reason === "missing"
            ? `no Job ${jobId}: it was never enqueued, or was deleted`
            : `the Export Job ${jobId} succeeded but did not record its file: look in finished-videos/`,
      }),
    timeout: {
      ms: input.timeoutMs,
      error: () =>
        new ExportWaitTimeoutError({
          jobId: input.jobId,
          log: input.log,
          message: `the Export Job ${input.jobId} had not finished after ${input.timeoutMs / 1000}s. It is still going: run the same 'cvm video export' again to keep waiting on it (it starts no second Export), or pass a longer --timeout.`,
        }),
    },
    onWaiting: (job) =>
      input.onWaiting({
        event: "waiting",
        jobId: job.id,
        message:
          "the sidecar is not running: the Export starts when it does (`pnpm dev` or `pnpm start` runs it)",
      }),
  }).pipe(Effect.map((exported) => exported.path));
