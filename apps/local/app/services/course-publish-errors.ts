import { Data } from "effect";

export class PublishValidationError extends Data.TaggedError(
  "PublishValidationError"
)<{
  courseViewLintCount?: number;
  activeClipMockupVideos?: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly clipMockupCount: number;
  }>;
  failedExportVideoIds?: string[];
  /** The first failed Video's error — what the author needs to act on. */
  exportFailureMessage?: string;
  missingVideoIds?: string[];
  unfrozenCourseVersionId?: string;
  /** The Commit found another Commit of the course already wearing this name. */
  versionNameTaken?: string;
}> {}

/**
 * A caught landing failure: the release did not land in Dropbox. The tag keeps
 * "Commit" because it crosses the RPC wire and maps to exit 4 (spec #2819).
 * Per issue #1401 this is TERMINAL for the run: by the time it surfaces
 * (after one in-flight retry for `sync_failed`; immediately for
 * `missing_assets`) the Commit's Publish Status is failed. Nothing is
 * deleted: the Commit stays, so recovery is "fix the cause and Publish it
 * again" while it is the head.
 */
export class PublishCommitFailedError extends Data.TaggedError(
  "PublishCommitFailedError"
)<{
  commitId: string;
  newDraftVersionId: string;
  reason: "sync_failed" | "missing_assets";
  missingVideoIds?: string[];
  /**
   * What actually broke, for a `sync_failed`. The reason code names the PHASE;
   * this names the failure inside it — a missing `DROPBOX_APP_KEY`, a rejected
   * upload — which is the only part an author can act on. Optional because
   * `missing_assets` says everything in `missingVideoIds`. The CLI renders it:
   * `serializeError` in `app/cli/render.ts` asks for `message` by name.
   */
  message?: string;
}> {}

export class ExportError extends Data.TaggedError("ExportError")<{
  message: string;
  /**
   * The failure underneath, kept so the Video's log can show it
   * (`formatFailureCause` walks `cause`). Left out when the export itself
   * is the first thing that went wrong — never `null`: Effect's logger
   * renders any defined `cause` as `[cause]: Error: null`, a cause that
   * reads like a lost one.
   */
  cause?: unknown;
}> {}
