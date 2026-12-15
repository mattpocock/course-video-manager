import { Data, Effect, Schema } from "effect";
import { RENDER_VERTICAL_EVENTS } from "@/features/jobs/render-vertical-job";
import { RenderVerticalError } from "@/services/render-vertical-video-service";
import { NotFoundError } from "@/cli/errors";
import { followJob, type RecordedJobError } from "./follow-job";

/**
 * `cvm short render`: follow the `render-vertical` Job the Sidecar runs until
 * it settles. A failed attempt that has attempts left goes back to `queued`,
 * so only the Job's last word counts.
 */

/** The Job was cut off and not put back (its Sidecar stopped mid-render). */
export class ShortRenderInterruptedError extends Data.TaggedError(
  "ShortRenderInterruptedError"
)<{ readonly jobId: string; readonly message: string }> {}

/** The Job is gone, or succeeded without saying which file it wrote. */
export class ShortRenderLostError extends Data.TaggedError(
  "ShortRenderLostError"
)<{ readonly jobId: string; readonly message: string }> {}

export class ShortRenderFailedError extends Data.TaggedError(
  "ShortRenderFailedError"
)<{ readonly message: string; readonly failedWith?: string }> {}

const RenderedEvent = Schema.Struct({ path: Schema.String });

const rebuildFailure = (error: RecordedJobError) => {
  const message = error.message ?? "the vertical render failed";
  switch (error.tag) {
    case "RenderVerticalError":
      return new RenderVerticalError({ cause: undefined, message });
    case "NotFoundError":
      return new NotFoundError({ entity: "video", message });
    case null:
    default:
      return new ShortRenderFailedError({
        message,
        ...(error.tag === null ? {} : { failedWith: error.tag }),
      });
  }
};

export const waitForShortRender = (input: {
  readonly jobId: string;
  readonly pollMs: number;
  /** A line for STDERR: only ever that the Sidecar is not running. */
  readonly onWaiting: (line: Record<string, unknown>) => Effect.Effect<void>;
}) =>
  followJob({
    jobId: input.jobId,
    pollMs: input.pollMs,
    result: { event: RENDER_VERTICAL_EVENTS.rendered, schema: RenderedEvent },
    failed: rebuildFailure,
    interrupted: (job) =>
      new ShortRenderInterruptedError({
        jobId: job.id,
        message: `the render Job ${job.id} was cut off (its Sidecar stopped). Run 'cvm short render' again.`,
      }),
    lost: (reason, jobId) =>
      new ShortRenderLostError({
        jobId,
        message:
          reason === "missing"
            ? `no Job ${jobId}: it was never enqueued, or was deleted`
            : `the render Job ${jobId} succeeded but did not record its file: look in finished-videos/`,
      }),
    onWaiting: () =>
      input.onWaiting({
        event: "waiting",
        message:
          "the sidecar is not running: the render starts when it does (`pnpm dev` or `pnpm start` runs it)",
      }),
  }).pipe(Effect.map((rendered) => rendered.path));
