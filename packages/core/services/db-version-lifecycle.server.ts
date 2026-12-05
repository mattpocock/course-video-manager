import { type Database } from "./drizzle-service.server.js";
import { courseVersions, jobs } from "../db/schema.js";
import {
  NotFoundError,
  NotHeadCommitError,
  type NotHeadCommitReason,
  PendingVersionExistsError,
  UnknownDBServiceError,
  VersionNotPendingError,
} from "./db-service-errors.js";
import { lockCourseForVersionMutation } from "./db-version-mutation.server.js";
import { withDbTransaction } from "./with-db-transaction.server.js";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { Effect } from "effect";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export type PublishableState = "committed" | "published";

export type StartPublishInput = {
  readonly courseId: string;
  readonly commitId: string;
};

const PUBLISHABLE_STATES: ReadonlyArray<PublishableState> = [
  "committed",
  "published",
];

export const startPublishIn = (
  transaction: Database,
  input: StartPublishInput
) =>
  Effect.gen(function* () {
    yield* lockCourseForVersionMutation(transaction, input.courseId);
    const target = yield* makeDbCall(() =>
      transaction.query.courseVersions.findFirst({
        where: eq(courseVersions.id, input.commitId),
        columns: { id: true, repoId: true, commitState: true },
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
      transaction.query.courseVersions.findFirst({
        where: and(
          eq(courseVersions.repoId, input.courseId),
          ne(courseVersions.commitState, "draft")
        ),
        orderBy: desc(courseVersions.createdAt),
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
    if (target.commitState === "draft") {
      return yield* refuse("draft");
    }
    if (head?.id !== target.id) {
      return yield* refuse("older-commit");
    }
    const existingPending = yield* makeDbCall(() =>
      transaction.query.courseVersions.findFirst({
        where: and(
          eq(courseVersions.repoId, input.courseId),
          eq(courseVersions.commitState, "pending")
        ),
        columns: { id: true },
      })
    );
    if (existingPending) {
      return yield* new PendingVersionExistsError({
        repoId: input.courseId,
        pendingVersionId: existingPending.id,
      });
    }
    const previousState = PUBLISHABLE_STATES.find(
      (state) => state === target.commitState
    );
    if (previousState === undefined) {
      return yield* new NotFoundError({
        type: "startPublish",
        params: input,
        message: `${input.commitId} is ${target.commitState}, so no Publish can start from it`,
      });
    }
    const [started] = yield* makeDbCall(() =>
      transaction
        .update(courseVersions)
        .set({ commitState: "pending" })
        .where(
          and(
            eq(courseVersions.id, input.commitId),
            eq(courseVersions.commitState, previousState)
          )
        )
        .returning()
    );
    if (!started) {
      return yield* new UnknownDBServiceError({
        cause: `The Commit ${input.commitId} changed state while its Publish started`,
      });
    }
    return { commit: started, previousState };
  });

/**
 * The Pending-side lifecycle verbs (issues #1348/#1401), split out of
 * db-version-operations.server.ts for the repo's per-file token budget (same
 * pattern as db-video-operations.write.server.ts). Spread into
 * VersionOperationsService's returned object, so callers see them as ordinary
 * service methods. Commit lives in db-version-mutation.server.ts; these start
 * a Commit's Publish, end it, and read the commitState.
 */
export const createVersionLifecycleOps = (db: Database) => {
  const getVersionRow = Effect.fn("getVersionRow")(function* (
    versionId: string
  ) {
    const version = yield* makeDbCall(() =>
      db.query.courseVersions.findFirst({
        where: eq(courseVersions.id, versionId),
      })
    );
    if (!version) {
      return yield* new NotFoundError({
        type: "getVersionRow",
        params: { versionId },
      });
    }
    return version;
  });

  const startPublish = Effect.fn("startPublish")(function* (
    input: StartPublishInput
  ) {
    return yield* withDbTransaction(db, (transaction) =>
      startPublishIn(transaction, input)
    );
  });

  const abandonPublish = Effect.fn("abandonPublish")(function* (
    commitId: string,
    previousState: PublishableState
  ) {
    const [abandoned] = yield* makeDbCall(() =>
      db
        .update(courseVersions)
        .set({ commitState: previousState })
        .where(
          and(
            eq(courseVersions.id, commitId),
            eq(courseVersions.commitState, "pending")
          )
        )
        .returning()
    );
    if (!abandoned) {
      const version = yield* getVersionRow(commitId);
      return yield* new VersionNotPendingError({
        versionId: commitId,
        commitState: version.commitState,
      });
    }
    return abandoned;
  });

  /**
   * Promote (issue #1348): the Pending → Published transition, recorded after
   * the Dropbox `course.json` atomic rename (the external receipt) lands the
   * release. Acts only on a Pending row; anything else is a lifecycle bug.
   */
  const promotePendingVersion = Effect.fn("promotePendingVersion")(function* (
    versionId: string
  ) {
    const [promoted] = yield* makeDbCall(() =>
      db
        .update(courseVersions)
        .set({ commitState: "published" })
        .where(
          and(
            eq(courseVersions.id, versionId),
            eq(courseVersions.commitState, "pending")
          )
        )
        .returning()
    );

    if (!promoted) {
      const version = yield* getVersionRow(versionId);
      return yield* new VersionNotPendingError({
        versionId,
        commitState: version.commitState,
      });
    }

    return promoted;
  });

  /**
   * Discard (issues #1348/#1401): delete a Pending Version whose release did
   * not land. Deletes ONLY a `pending` row — a Draft or Published Version can
   * never be discarded — and cascades to its sections/lessons/videos, which
   * are the Commit's copies. The Draft they were copied from is untouched,
   * archived rows and all, so nothing the author made is lost.
   */
  const discardPendingVersion = Effect.fn("discardPendingVersion")(function* (
    versionId: string,
    options: { readonly restoreDraftChanges: boolean }
  ) {
    const version = yield* getVersionRow(versionId);
    if (version.commitState !== "pending") {
      return yield* new VersionNotPendingError({
        versionId,
        commitState: version.commitState,
      });
    }

    yield* withDbTransaction(db, (transaction) =>
      Effect.gen(function* () {
        const thisPending = and(
          eq(courseVersions.id, versionId),
          eq(courseVersions.commitState, "pending")
        );
        const existedBeforeItsPublish = yield* makeDbCall(() =>
          transaction
            .select({ id: jobs.id })
            .from(jobs)
            .where(
              and(
                eq(jobs.kind, "publish"),
                sql`${jobs.params}->>'commitId' = ${versionId}`
              )
            )
            .limit(1)
        );
        yield* makeDbCall(() =>
          existedBeforeItsPublish.length > 0
            ? transaction
                .update(courseVersions)
                .set({ commitState: "committed" })
                .where(thisPending)
            : transaction.delete(courseVersions).where(thisPending)
        );
        if (options.restoreDraftChanges) {
          yield* makeDbCall(() =>
            transaction
              .update(courseVersions)
              .set({ hasChanges: true })
              .where(
                and(
                  eq(courseVersions.repoId, version.repoId),
                  eq(courseVersions.commitState, "draft")
                )
              )
          );
        }
      })
    );

    return version;
  });

  /** The newest Published Version of a course, by commit state — not position. */
  const getLatestPublishedVersion = Effect.fn("getLatestPublishedVersion")(
    function* (repoId: string) {
      return yield* makeDbCall(() =>
        db.query.courseVersions.findFirst({
          where: and(
            eq(courseVersions.repoId, repoId),
            eq(courseVersions.commitState, "published")
          ),
          orderBy: desc(courseVersions.createdAt),
        })
      );
    }
  );

  /** The course's Pending Version, if one exists (at most one per course). */
  const getPendingVersion = Effect.fn("getPendingVersion")(function* (
    repoId: string
  ) {
    return yield* makeDbCall(() =>
      db.query.courseVersions.findFirst({
        where: and(
          eq(courseVersions.repoId, repoId),
          eq(courseVersions.commitState, "pending")
        ),
      })
    );
  });

  return {
    startPublish,
    abandonPublish,
    promotePendingVersion,
    discardPendingVersion,
    getLatestPublishedVersion,
    getPendingVersion,
  };
};
