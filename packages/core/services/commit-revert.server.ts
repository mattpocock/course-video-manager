import { commitMessage } from "./commit-message.js";
import { and, eq, ne } from "drizzle-orm";
import { Effect } from "effect";
import {
  commitParents,
  commits,
  conflicts as conflictRows,
} from "../db/schema.js";
import { ActingUser } from "./acting-user.js";
import { authorize } from "./authorize.server.js";
import { mainBranchHeadId, openBranchNamed } from "./branch-lookup.server.js";
import { freeCommitName } from "./branch-update.server.js";
import { createBranchOperations } from "./db-branch-operations.server.js";
import { createChangeRequestOperations } from "./change-request-operations.server.js";
import { isInHistoryOf } from "./commit-ancestry.server.js";
import {
  conflictValues,
  pendingConflicts,
  type ConflictView,
} from "./conflict-operations.server.js";
import { copyVersionIntoCommit } from "./db-version-copy.server.js";
import {
  commitDraftThen,
  lockCourseForVersionMutation,
} from "./db-version-mutation.server.js";
import {
  NotFoundError,
  RevertRefusedError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import type { Database } from "./drizzle-service.server.js";
import { recordEdit } from "./edit-log.server.js";
import { applyMergedTree } from "./merge-writer.server.js";
import { reportLanding, TargetBranch } from "./target-branch.js";
import { diffTrees } from "./tree-diff.js";
import { mergeTrees } from "./tree-merge.js";
import { loadTreeSnapshot } from "./tree-snapshot.server.js";
import { withDbTransaction } from "./with-db-transaction.server.js";
import type { ChangeRequestView } from "./change-request-view.server.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export const revertBranchName = (commitId: string) =>
  `revert-${commitId.slice(0, 8)}`;

export const defaultRevertName = (reverted: { name: string }) =>
  `Revert "${reverted.name}"`;

export const defaultRevertDescription = (
  reverted: { id: string; name: string },
  restored: { name: string }
) =>
  `Reverts Commit "${reverted.name}" (${reverted.id}): undoes its changes against "${restored.name}", keeping every Commit after it.`;

export interface CommitRevert {
  readonly branch: string;
  readonly reverted: { readonly id: string; readonly name: string };
  readonly restored: { readonly id: string; readonly name: string };
  readonly commit: { readonly id: string; readonly name: string } | null;
  readonly changeRequest: ChangeRequestView;
  readonly conflicts: readonly ConflictView[];
}

const commitNamed = (db: Database, commitId: string) =>
  Effect.flatMap(
    tryDb(() =>
      db
        .select({
          id: commits.id,
          name: commits.name,
          courseId: commits.repoId,
        })
        .from(commits)
        .where(and(eq(commits.id, commitId), ne(commits.commitState, "draft")))
    ),
    ([row]) =>
      row === undefined
        ? Effect.fail(
            new NotFoundError({
              type: "revertCommit",
              params: { commitId },
              message: `No Commit ${commitId}`,
            })
          )
        : Effect.succeed(row)
  );

const firstParentOf = (db: Database, commitId: string) =>
  Effect.map(
    tryDb(() =>
      db
        .select({ id: commits.id, name: commits.name })
        .from(commitParents)
        .innerJoin(commits, eq(commits.id, commitParents.parentId))
        .where(
          and(
            eq(commitParents.commitId, commitId),
            eq(commitParents.position, 0)
          )
        )
    ),
    ([row]) => row ?? null
  );

export const revertCommit = Effect.fn("revertCommit")(function* (
  db: Database,
  commitId: string
) {
  const user = yield* ActingUser;
  const found = yield* commitNamed(db, commitId);
  const courseId = found.courseId;
  const branch = revertBranchName(commitId);
  const refused = (
    reason: RevertRefusedError["reason"],
    headCommitId: string | null
  ) =>
    new RevertRefusedError({
      courseId,
      commitId,
      headCommitId,
      branch,
      reason,
    });
  const result = yield* withDbTransaction(db, (tx) =>
    Effect.gen(function* () {
      yield* authorize(tx, "revert", courseId);
      yield* lockCourseForVersionMutation(tx, courseId);
      const head = yield* mainBranchHeadId(tx, courseId);
      if (!(yield* isInHistoryOf(tx, commitId, head))) {
        return yield* refused("not-on-main", head);
      }
      const restored = yield* firstParentOf(tx, commitId);
      if (restored === null) return yield* refused("first-commit", head);
      const open = yield* openBranchNamed(tx, courseId, branch).pipe(
        Effect.as(true),
        Effect.catchTag("BranchRefusedError", () => Effect.succeed(false))
      );
      if (open) return yield* refused("already-reverting", head);

      yield* createBranchOperations(tx).createBranch(courseId, branch);
      const { branch: row, draftId } = yield* openBranchNamed(
        tx,
        courseId,
        branch
      );
      const base = yield* loadTreeSnapshot(tx, commitId);
      const theirs = yield* loadTreeSnapshot(tx, restored.id);
      const mergeInto = (ours: Awaited<typeof base>) => {
        const { merged, conflicts } = mergeTrees(base, ours, theirs);
        return {
          merged,
          conflicts,
          apply: applyMergedTree(tx, {
            draftId,
            ours,
            theirs,
            theirsVersionId: restored.id,
            merged,
          }),
        };
      };
      const ours = yield* loadTreeSnapshot(tx, draftId);
      const merge = mergeInto(ours);
      if (
        merge.conflicts.length === 0 &&
        diffTrees(ours, merge.merged).length === 0
      ) {
        return yield* refused("nothing-to-revert", head);
      }
      yield* recordEdit(tx, {
        kind: "commit",
        id: commitId,
        action: "revert",
        commitId: draftId,
      });

      let made: { id: string; name: string } | null = null;
      if (merge.conflicts.length > 0) {
        yield* merge.apply;
        const stored = yield* tryDb(() =>
          tx
            .insert(conflictRows)
            .values(
              merge.conflicts.map((c) => ({
                ...conflictValues(c),
                branchId: row.id,
                mergedCommitId: restored.id,
              }))
            )
            .returning({ id: conflictRows.id })
        );
        for (const conflict of stored) {
          yield* recordEdit(tx, {
            kind: "conflict",
            id: conflict.id,
            action: "create",
          });
        }
      } else {
        const name = yield* freeCommitName(
          tx,
          courseId,
          defaultRevertName(found)
        );
        const { commit } = yield* commitDraftThen(
          tx,
          {
            courseId,
            message: commitMessage(
              name,
              defaultRevertDescription(found, restored)
            ),
          },
          (transaction, copy) =>
            Effect.gen(function* () {
              yield* mergeInto(yield* loadTreeSnapshot(transaction, draftId))
                .apply;
              return yield* copyVersionIntoCommit(transaction, copy);
            }).pipe(Effect.provideService(ActingUser, user)),
          () => Effect.void
        );
        made = { id: commit.id, name: commit.name };
      }

      const changeRequest = yield* createChangeRequestOperations(
        tx
      ).openChangeRequest(
        courseId,
        defaultRevertName(found),
        defaultRevertDescription(found, restored)
      );
      const revert: CommitRevert = {
        branch,
        reverted: { id: found.id, name: found.name },
        restored,
        commit: made,
        changeRequest,
        conflicts: yield* pendingConflicts(tx, row.id),
      };
      return revert;
    }).pipe(Effect.provideService(TargetBranch, TargetBranch.named(branch)))
  );
  yield* reportLanding(branch);
  return result;
});
