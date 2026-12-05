import { Config, Data, Effect } from "effect";
import { VersionOperationsService } from "@/services/db-version-operations.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { NotFoundError } from "@/services/db-service-errors";
import { JobOperationsService } from "@cvm/core/services/db-job-operations.server";
import type { PublishStatus } from "@cvm/core/services/commit";
import { download } from "./dropbox-http-client";
import { getValidDropboxAccessToken } from "./dropbox-auth-service";

export type InProgressPublish = {
  commitId: string;
  commitName: string;
  receiptState: "landed" | "absent" | "unreadable";
};

export const readInProgressPublish = Effect.fn("readInProgressPublish")(
  function* (input: { courseId: string; courseName: string }) {
    const versionOps = yield* VersionOperationsService;
    const inProgress = yield* versionOps.getPublishInProgress(input.courseId);
    if (!inProgress) return null;

    const dropboxRemotePath = yield* Config.string("DROPBOX_REMOTE_PATH");
    const courseJsonPath = `${dropboxRemotePath}/${input.courseName}/course.json`;

    const accessToken = yield* getValidDropboxAccessToken.pipe(
      Effect.catchAll(() => Effect.succeed<string | null>(null))
    );

    if (!accessToken) {
      return {
        commitId: inProgress.id,
        commitName: inProgress.name,
        receiptState: "unreadable" as const,
      } satisfies InProgressPublish;
    }

    const receiptState: InProgressPublish["receiptState"] = yield* download({
      accessToken,
      path: courseJsonPath,
    }).pipe(
      Effect.map((buffer): InProgressPublish["receiptState"] => {
        try {
          const doc: unknown = JSON.parse(buffer.toString("utf-8"));
          const namesThisCommit =
            typeof doc === "object" &&
            doc !== null &&
            "courseVersionId" in doc &&
            doc.courseVersionId === inProgress.id;
          return namesThisCommit ? "landed" : "absent";
        } catch {
          return "unreadable";
        }
      }),
      Effect.catchTag("DropboxApiError", (error) =>
        Effect.succeed<InProgressPublish["receiptState"]>(
          error.status === 409 ? "absent" : "unreadable"
        )
      )
    );

    return {
      commitId: inProgress.id,
      commitName: inProgress.name,
      receiptState,
    } satisfies InProgressPublish;
  }
);

export class PublishReconcileRefusedError extends Data.TaggedError(
  "PublishReconcileRefusedError"
)<{
  readonly reason: "publish-in-flight" | "receipt-unreadable";
  readonly commitId: string;
  readonly message: string;
}> {}

export type ReconciledPublish = {
  readonly commitId: string;
  readonly name: string;
  readonly publishStatus: Extract<PublishStatus, "landed" | "failed">;
};

export const reconcilePublish = Effect.fn("reconcilePublish")(
  function* (input: { courseId: string }) {
    const course = yield* (yield* CourseOperationsService).getCourseById(
      input.courseId
    );
    const inProgress = yield* readInProgressPublish({
      courseId: input.courseId,
      courseName: course.name,
    });
    if (!inProgress) {
      return yield* new NotFoundError({
        type: "publish in progress",
        params: { courseId: input.courseId },
        message: `course ${input.courseId} has no Publish in progress`,
      });
    }
    const refuse = (
      reason: PublishReconcileRefusedError["reason"],
      message: string
    ) =>
      new PublishReconcileRefusedError({
        reason,
        commitId: inProgress.commitId,
        message,
      });

    const live = yield* (yield* JobOperationsService).listRecentJobs({
      finishedWithinMs: 0,
    });
    if (
      live.some(
        ({ job }) =>
          job.kind === "publish" &&
          job.subjectId === input.courseId &&
          (job.status === "queued" || job.status === "running")
      )
    ) {
      return yield* refuse(
        "publish-in-flight",
        "this course's Publish is still queued or running; it lands or fails on its own"
      );
    }
    if (inProgress.receiptState === "unreadable") {
      return yield* refuse(
        "receipt-unreadable",
        `the course.json receipt could not be read, so whether ${inProgress.commitName} landed is unknown. It is left in progress: check Dropbox, then reconcile again`
      );
    }
    const versionOps = yield* VersionOperationsService;
    const landed = inProgress.receiptState === "landed";
    const ended = landed
      ? yield* versionOps.landPublish(inProgress.commitId)
      : yield* versionOps.failPublish(inProgress.commitId);
    return {
      commitId: ended.id,
      name: ended.name,
      publishStatus: landed ? "landed" : "failed",
    } satisfies ReconciledPublish;
  }
);
