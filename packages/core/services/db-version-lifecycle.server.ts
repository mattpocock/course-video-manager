import { type Database } from "./drizzle-service.server.js";
import { commits } from "../db/schema.js";
import {
  NotFoundError,
  NotHeadCommitError,
  type NotHeadCommitReason,
  PublishInProgressError,
  PublishNotInProgressError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import {
  isCommit,
  publishStatusOf,
  storedStateOf,
  type PublishStatus,
} from "./commit.js";
import { lockCourseForVersionMutation } from "./db-version-mutation.server.js";
import { withDbTransaction } from "./with-db-transaction.server.js";
import { authorize } from "./authorize.server.js";
import { recordEdit } from "./edit-log.server.js";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { Effect } from "effect";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export type StartPublishInput = {
  readonly courseId: string;
  readonly commitId: string;
};

const STARTABLE_FROM: ReadonlyArray<PublishStatus> = [
  "none",
  "landed",
  "failed",
];

const IN_PROGRESS = storedStateOf("in_progress");

export const startPublishIn = (
  transaction: Database,
  input: StartPublishInput
) =>
  Effect.gen(function* () {
    yield* authorize(transaction, "publish", input.courseId);
    yield* lockCourseForVersionMutation(transaction, input.courseId);
    const target = yield* makeDbCall(() =>
      transaction.query.commits.findFirst({
        where: eq(commits.id, input.commitId),
      })
    );
    if (!target) {
      return yield* new NotFoundError({
        type: "startPublish",
        params: input,
        message: `No Commit ${input.commitId}`,
      });
    }
    const head = yield* makeDbCall(() =>
      transaction.query.commits.findFirst({
        where: and(
          eq(commits.repoId, input.courseId),
          ne(commits.commitState, "draft")
        ),
        orderBy: desc(commits.createdAt),
        columns: { id: true },
      })
    );
    const refuse = (reason: NotHeadCommitReason) =>
      new NotHeadCommitError({
        courseId: input.courseId,
        commitId: input.commitId,
        headCommitId: head?.id ?? null,
        reason,
      });
    if (target.repoId !== input.courseId) {
      return yield* refuse("other-course");
    }
    if (!isCommit(target)) {
      return yield* refuse("draft");
    }
    if (head?.id !== target.id) {
      return yield* refuse("older-commit");
    }
    const inProgress = yield* makeDbCall(() =>
      transaction.query.commits.findFirst({
        where: and(
          eq(commits.repoId, input.courseId),
          eq(commits.commitState, IN_PROGRESS)
        ),
        columns: { id: true },
      })
    );
    if (inProgress) {
      return yield* new PublishInProgressError({
        courseId: input.courseId,
        commitId: inProgress.id,
      });
    }
    const [started] = yield* makeDbCall(() =>
      transaction
        .update(commits)
        .set({ commitState: IN_PROGRESS })
        .where(
          and(
            eq(commits.id, input.commitId),
            inArray(commits.commitState, STARTABLE_FROM.map(storedStateOf))
          )
        )
        .returning()
    );
    if (!started || !isCommit(started)) {
      return yield* new UnknownDBServiceError({
        cause: `The Commit ${input.commitId} changed state while its Publish started`,
      });
    }
    yield* recordEdit(transaction, {
      kind: "commit",
      id: started.id,
      action: "publish",
      commitId: started.id,
    });
    return { commit: started };
  });

/**
 * A Commit's Publish Status, after its Publish starts (issues #1348/#2825).
 * Split out of db-version-operations.server.ts for the repo's per-file token
 * budget, and spread into CommitOperationsService's returned object. Commit
 * lives in db-version-mutation.server.ts; these start a Commit's Publish and
 * end it, landed or failed. Nothing here deletes a Commit.
 */
export const createVersionLifecycleOps = (db: Database) => {
  const startPublish = Effect.fn("startPublish")(function* (
    input: StartPublishInput
  ) {
    return yield* withDbTransaction(db, (transaction) =>
      startPublishIn(transaction, input)
    );
  });

  const endPublish = (commitId: string, outcome: "landed" | "failed") =>
    Effect.gen(function* () {
      const [ended] = yield* makeDbCall(() =>
        db
          .update(commits)
          .set({ commitState: storedStateOf(outcome) })
          .where(
            and(eq(commits.id, commitId), eq(commits.commitState, IN_PROGRESS))
          )
          .returning()
      );
      if (ended && isCommit(ended)) return ended;
      const row = yield* makeDbCall(() =>
        db.query.commits.findFirst({
          where: eq(commits.id, commitId),
        })
      );
      if (!row) {
        return yield* new NotFoundError({
          type: "endPublish",
          params: { commitId },
        });
      }
      return yield* new PublishNotInProgressError({
        commitId,
        publishStatus: isCommit(row) ? publishStatusOf(row) : null,
      });
    });

  /**
   * The `course.json` receipt landed (the Dropbox atomic rename), so the
   * Commit's Publish Status becomes landed.
   */
  const landPublish = Effect.fn("landPublish")(function* (commitId: string) {
    return yield* endPublish(commitId, "landed");
  });

  /**
   * The Publish did not land. The Commit stays, failed, and can be Published
   * again while it is the head.
   */
  const failPublish = Effect.fn("failPublish")(function* (commitId: string) {
    return yield* endPublish(commitId, "failed");
  });

  /** The Course's Commit with a Publish in progress, if any (at most one). */
  const getPublishInProgress = Effect.fn("getPublishInProgress")(function* (
    courseId: string
  ) {
    const row = yield* makeDbCall(() =>
      db.query.commits.findFirst({
        where: and(
          eq(commits.repoId, courseId),
          eq(commits.commitState, IN_PROGRESS)
        ),
      })
    );
    return row !== undefined && isCommit(row) ? row : undefined;
  });

  return {
    startPublish,
    landPublish,
    failPublish,
    getPublishInProgress,
  };
};
