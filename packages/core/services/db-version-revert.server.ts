import { Effect } from "effect";
import { and, desc, eq, ne } from "drizzle-orm";
import { courseVersions } from "../db/schema.js";
import type { Database } from "./drizzle-service.server.js";
import {
  CommitNameTakenError,
  NotFoundError,
  RevertRefusedError,
  type RevertRefusedReason,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import { isCommit, storedStateOf, type Commit } from "./commit.js";
import { lockCourseForVersionMutation } from "./db-version-mutation.server.js";
import { copyVersionIntoCommit } from "./db-version-copy.server.js";
import { restoreDraftTo } from "./db-draft-restore.server.js";
import { withDbTransaction } from "./with-db-transaction.server.js";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export type RevertHeadCommitInput = {
  readonly courseId: string;
  readonly commitId?: string | undefined;
  readonly name?: string | undefined;
  readonly description?: string | undefined;
};

export const defaultRevertName = (reverted: { name: string }) =>
  `Revert "${reverted.name}"`;

export const defaultRevertDescription = (
  reverted: { id: string; name: string },
  restored: { name: string }
) =>
  `Reverts Commit "${reverted.name}" (${reverted.id}): the content goes back to Commit "${restored.name}".`;

const lockDraft = (transaction: Database, courseId: string) =>
  Effect.gen(function* () {
    const [draft] = yield* makeDbCall(() =>
      transaction
        .select({
          id: courseVersions.id,
          hasChanges: courseVersions.hasChanges,
        })
        .from(courseVersions)
        .where(
          and(
            eq(courseVersions.repoId, courseId),
            eq(courseVersions.commitState, "draft")
          )
        )
        .for("update")
    );
    if (!draft) {
      return yield* new NotFoundError({
        type: "revertHeadCommit",
        params: { courseId },
        message: `Course ${courseId} has no Draft`,
      });
    }
    return draft;
  });

const refusalOf = (
  input: RevertHeadCommitInput,
  commits: ReadonlyArray<Commit>,
  draftHasChanges: boolean
): RevertRefusedReason | null => {
  const [head, parent] = commits;
  if (input.commitId !== undefined && input.commitId !== head?.id) {
    return "not-head";
  }
  if (head === undefined) return "no-commit";
  if (parent === undefined) return "first-commit";
  if (commits.some((c) => c.commitState === storedStateOf("in_progress"))) {
    return "publish-in-progress";
  }
  return draftHasChanges ? "uncommitted-changes" : null;
};

const freeName = (
  wanted: string,
  explicit: boolean,
  taken: ReadonlyMap<string, string>,
  courseId: string
) =>
  Effect.gen(function* () {
    const holder = taken.get(wanted);
    if (holder === undefined) return wanted;
    if (explicit) {
      return yield* new CommitNameTakenError({
        repoId: courseId,
        name: wanted,
        existingVersionId: holder,
      });
    }
    let n = 2;
    while (taken.has(`${wanted} (${n})`)) n++;
    return `${wanted} (${n})`;
  });

export const revertHeadCommit = (db: Database, input: RevertHeadCommitInput) =>
  withDbTransaction(db, (transaction) =>
    Effect.gen(function* () {
      yield* lockCourseForVersionMutation(transaction, input.courseId);
      const draft = yield* lockDraft(transaction, input.courseId);
      const rows = yield* makeDbCall(() =>
        transaction.query.courseVersions.findMany({
          where: and(
            eq(courseVersions.repoId, input.courseId),
            ne(courseVersions.commitState, "draft")
          ),
          orderBy: desc(courseVersions.createdAt),
        })
      );
      const commits = rows.filter(isCommit);
      const [head, parent] = commits;
      const reason = refusalOf(input, commits, draft.hasChanges);
      if (reason !== null || head === undefined || parent === undefined) {
        return yield* new RevertRefusedError({
          courseId: input.courseId,
          commitId: input.commitId ?? head?.id ?? null,
          headCommitId: head?.id ?? null,
          reason: reason ?? "no-commit",
        });
      }
      const name = yield* freeName(
        input.name ?? defaultRevertName(head),
        input.name !== undefined,
        new Map(commits.map((c) => [c.name, c.id])),
        input.courseId
      );
      const [row] = yield* makeDbCall(() =>
        transaction
          .insert(courseVersions)
          .values({
            repoId: input.courseId,
            name,
            description:
              input.description ?? defaultRevertDescription(head, parent),
            commitState: storedStateOf("none"),
          })
          .returning()
      );
      if (!row || !isCommit(row)) {
        return yield* new UnknownDBServiceError({
          cause: "The Revert's Commit row was not returned",
        });
      }
      yield* copyVersionIntoCommit(transaction, {
        sourceId: parent.id,
        commitId: row.id,
        parentCommitId: head.id,
      });
      yield* restoreDraftTo(transaction, {
        draftId: draft.id,
        sourceId: row.id,
      });
      yield* makeDbCall(() =>
        transaction
          .update(courseVersions)
          .set({ hasChanges: false })
          .where(eq(courseVersions.id, draft.id))
      );
      return { commit: row, reverted: head, restored: parent };
    })
  );
