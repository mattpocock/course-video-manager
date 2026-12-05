import { type Database } from "./drizzle-service.server.js";
import { courseVersions } from "../db/schema.js";
import {
  NotFoundError,
  PendingVersionExistsError,
  UnknownDBServiceError,
  VersionNotPendingError,
} from "./db-service-errors.js";
import { lockCourseForVersionMutation } from "./db-version-mutation.server.js";
import { withDbTransaction } from "./with-db-transaction.server.js";
import { and, desc, eq } from "drizzle-orm";
import { Effect } from "effect";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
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

  const startPublish = Effect.fn("startPublish")(function* (commitId: string) {
    return yield* withDbTransaction(db, (transaction) =>
      Effect.gen(function* () {
        const commit = yield* getVersionRow(commitId);
        yield* lockCourseForVersionMutation(transaction, commit.repoId);
        const existingPending = yield* makeDbCall(() =>
          transaction.query.courseVersions.findFirst({
            where: and(
              eq(courseVersions.repoId, commit.repoId),
              eq(courseVersions.commitState, "pending")
            ),
            columns: { id: true },
          })
        );
        if (existingPending) {
          return yield* new PendingVersionExistsError({
            repoId: commit.repoId,
            pendingVersionId: existingPending.id,
          });
        }
        const [started] = yield* makeDbCall(() =>
          transaction
            .update(courseVersions)
            .set({ commitState: "pending" })
            .where(
              and(
                eq(courseVersions.id, commitId),
                eq(courseVersions.commitState, "committed")
              )
            )
            .returning()
        );
        if (!started) {
          return yield* new NotFoundError({
            type: "startPublish",
            params: { commitId },
            message: `${commitId} is not a Commit that was never Published`,
          });
        }
        return started;
      })
    );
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
    versionId: string
  ) {
    const version = yield* getVersionRow(versionId);
    if (version.commitState !== "pending") {
      return yield* new VersionNotPendingError({
        versionId,
        commitState: version.commitState,
      });
    }

    yield* makeDbCall(() =>
      db.delete(courseVersions).where(
        and(
          eq(courseVersions.id, versionId),
          // Re-assert pending inside the DELETE itself so a concurrent
          // Promote can never race this into deleting a Published row.
          eq(courseVersions.commitState, "pending")
        )
      )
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
    promotePendingVersion,
    discardPendingVersion,
    getLatestPublishedVersion,
    getPendingVersion,
  };
};
