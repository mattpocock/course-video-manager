import { isMainDraftRow } from "./draft-row.js";
import { Effect } from "effect";
import { and, desc, eq, ne } from "drizzle-orm";
import { commitParents, commits } from "../db/schema.js";
import { mainBranchHeadId } from "./branch-lookup.server.js";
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
import { ActingUser } from "./acting-user.js";
import { recordEdit } from "./edit-log.server.js";
import { authorize } from "./authorize.server.js";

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
          id: commits.id,
          hasChanges: commits.hasChanges,
        })
        .from(commits)
        .where(and(eq(commits.repoId, courseId), isMainDraftRow))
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
  [head, parent]: readonly [Commit | undefined, Commit | undefined],
  draftHasChanges: boolean
): RevertRefusedReason | null => {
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
      yield* authorize(transaction, "revert", input.courseId);
      const maker = yield* ActingUser;
      yield* lockCourseForVersionMutation(transaction, input.courseId);
      const draft = yield* lockDraft(transaction, input.courseId);
      const rows = yield* makeDbCall(() =>
        transaction.query.commits.findMany({
          where: and(
            eq(commits.repoId, input.courseId),
            ne(commits.commitState, "draft")
          ),
          orderBy: desc(commits.createdAt),
        })
      );
      const history = rows.filter(isCommit);
      const headId = yield* mainBranchHeadId(transaction, input.courseId);
      const head = history.find((c) => c.id === headId);
      const [link] =
        head === undefined
          ? []
          : yield* makeDbCall(() =>
              transaction
                .select({ parentId: commitParents.parentId })
                .from(commitParents)
                .where(
                  and(
                    eq(commitParents.commitId, head.id),
                    eq(commitParents.position, 0)
                  )
                )
            );
      const parent = history.find((c) => c.id === link?.parentId);
      const reason = refusalOf(
        input,
        history,
        [head, parent],
        draft.hasChanges
      );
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
        new Map(history.map((c) => [c.name, c.id])),
        input.courseId
      );
      const [row] = yield* makeDbCall(() =>
        transaction
          .insert(commits)
          .values({
            repoId: input.courseId,
            name,
            description:
              input.description ?? defaultRevertDescription(head, parent),
            commitState: storedStateOf("none"),
            madeById: maker.id,
          })
          .returning()
      );
      if (!row || !isCommit(row)) {
        return yield* new UnknownDBServiceError({
          cause: "The Revert's Commit row was not returned",
        });
      }
      yield* recordEdit(transaction, {
        kind: "commit",
        id: row.id,
        action: "revert",
        commitId: row.id,
      });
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
          .update(commits)
          .set({ hasChanges: false })
          .where(eq(commits.id, draft.id))
      );
      return {
        commit: { ...row, madeBy: { id: maker.id, name: maker.name } },
        reverted: head,
        restored: parent,
      };
    })
  );
