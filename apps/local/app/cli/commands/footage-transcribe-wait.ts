import { Data, Effect, Schema } from "effect";
import { readFootageSidecar, sidecarPathFor } from "@/services/footage-cache";
import {
  CouldNotExtractAudioError,
  CouldNotTranscribeError,
} from "@/services/whisper-transcription-service";
import { FOOTAGE_TRANSCRIPTION_EVENTS } from "@/features/jobs/transcribe-footage-job";
import { parseError } from "@/cli/errors";
import { followJob, type RecordedJobError } from "./follow-job";

/**
 * `cvm footage transcribe`: follow the `transcribe-footage` Job the Sidecar
 * runs until it settles, and end as the in-process command did — the same
 * summary on STDOUT on success, the same tagged error (and so the same exit
 * code) on failure.
 */

/** What the command prints: the transcript's summary, counts not arrays. */
export interface FootageTranscribeSummary {
  readonly path: string;
  readonly sidecar: string;
  readonly sourceHash: string;
  readonly transcribedAt: string;
  readonly words: number;
  readonly segments: number;
}

/**
 * The Job was cut off and not put back (its Sidecar died, so the run was
 * lost). Running the command again resumes: the chunks Whisper already
 * answered are cached beside the file.
 */
export class FootageTranscriptionInterruptedError extends Data.TaggedError(
  "FootageTranscriptionInterruptedError"
)<{ readonly jobId: string; readonly message: string }> {}

/** The Job is gone, or succeeded without leaving a transcript to read. */
export class FootageTranscriptionLostError extends Data.TaggedError(
  "FootageTranscriptionLostError"
)<{ readonly jobId: string; readonly message: string }> {}

export class FootageTranscriptionFailedError extends Data.TaggedError(
  "FootageTranscriptionFailedError"
)<{ readonly message: string; readonly failedWith?: string }> {}

/** The Job's tag for a footage file that vanished before it ran. */
const FILE_MISSING_TAG = "FootageFileMissingError";

const TranscribedEvent = Schema.Struct({
  path: Schema.String,
  sidecar: Schema.String,
  sourceHash: Schema.String,
  transcribedAt: Schema.String,
  words: Schema.Number,
  segments: Schema.Number,
});

const summaryOnDisk = (jobId: string, path: string) =>
  Effect.gen(function* () {
    const sidecar = yield* readFootageSidecar(path).pipe(
      Effect.orElseSucceed(() => null)
    );
    if (!sidecar) {
      return yield* new FootageTranscriptionLostError({
        jobId,
        message: `the transcription Job ${jobId} succeeded, but no transcript is beside ${path}: run 'cvm footage transcribe' again`,
      });
    }
    return {
      path: sidecar.sourcePath,
      sidecar: sidecarPathFor(path),
      sourceHash: sidecar.sourceHash,
      transcribedAt: sidecar.transcribedAt,
      words: sidecar.words.length,
      segments: sidecar.segments.length,
    } satisfies FootageTranscribeSummary;
  });

const rebuildFailure = (error: RecordedJobError) => {
  const message = error.message ?? "the footage transcription failed";
  switch (error.tag) {
    case FILE_MISSING_TAG:
      return parseError(message, "footage");
    case "CouldNotTranscribeError":
      return new CouldNotTranscribeError({ cause: undefined, message });
    case "CouldNotExtractAudioError":
      return new CouldNotExtractAudioError({ cause: undefined, message });
    case null:
    default:
      return new FootageTranscriptionFailedError({
        message,
        ...(error.tag === null ? {} : { failedWith: error.tag }),
      });
  }
};

export const waitForFootageTranscription = (input: {
  readonly jobId: string;
  readonly path: string;
  readonly pollMs: number;
  /** A line for STDERR: only ever that the Sidecar is not running. */
  readonly onWaiting: (line: Record<string, unknown>) => Effect.Effect<void>;
}) =>
  followJob({
    jobId: input.jobId,
    pollMs: input.pollMs,
    result: {
      event: FOOTAGE_TRANSCRIPTION_EVENTS.transcribed,
      schema: TranscribedEvent,
    },
    onNoResult: (job) => summaryOnDisk(job.id, input.path),
    failed: rebuildFailure,
    interrupted: (job) =>
      new FootageTranscriptionInterruptedError({
        jobId: job.id,
        message: `the transcription of ${input.path} was cut off (its Sidecar stopped). Run 'cvm footage transcribe' again: the chunks Whisper already answered are cached and are not sent again.`,
      }),
    lost: (_reason, jobId) =>
      new FootageTranscriptionLostError({
        jobId,
        message: `no Job ${jobId}: it was never enqueued, or was deleted`,
      }),
    onWaiting: () =>
      input.onWaiting({
        event: "waiting",
        message:
          "the sidecar is not running: the transcription starts when it does (`pnpm dev` or `pnpm start` runs it)",
      }),
  });
