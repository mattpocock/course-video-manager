import { and, eq, sql } from "drizzle-orm";
import { Context, Effect } from "effect";
import {
  branches,
  changeRequests,
  commitParents,
  commits,
} from "../db/schema.js";
import { ActingUser } from "./acting-user.js";
import { authorize } from "./authorize.server.js";
import { mainBranchHeadId, openBranchNamed } from "./branch-lookup.server.js";
import { refuseWhileRecording } from "./branch-recording-guard.server.js";
import { commitsAheadOf } from "./branch-status.server.js";
import { freeCommitName } from "./branch-update.server.js";
import {
  ChangeRequestRefusedError,
  type ChangeRequestConflict,
  type ChangeRequestRefusedReason,
} from "./change-request-errors.js";
import {
  changeRequestNamed,
  toChangeRequestConflict,
  tryDb,
  type ChangeRequestView,
} from "./change-request-view.server.js";
import { MAIN_BRANCH_NAME } from "./commit.js";
import { pendingConflicts } from "./conflict-operations.server.js";
import { copyVersionIntoCommit } from "./db-version-copy.server.js";
import { lockCourseForVersionMutation } from "./db-version-mutation.server.js";
import { isMainDraftRow } from "./draft-row.js";
import type { Database } from "./drizzle-service.server.js";
import { asOneEdit } from "./edit-log.server.js";
import { applyMergedTree } from "./merge-writer.server.js";
import { TargetBranch } from "./target-branch.js";
import { diffTrees, EMPTY_TREE, countChangedEntities } from "./tree-diff.js";
import { mergeTrees } from "./tree-merge.js";
import { loadTreeSnapshot } from "./tree-snapshot.server.js";
import { withDbTransaction } from "./with-db-transaction.server.js";

const snapshotOf = (db: Database, commitId: string | null) =>
  commitId === null
    ? Effect.succeed(EMPTY_TREE)
    : loadTreeSnapshot(db, commitId);

const refusal = (
  cr: ChangeRequestView,
  reason: ChangeRequestRefusedReason,
  more: {
    readonly uncommittedChanges?: number;
    readonly conflicts?: readonly ChangeRequestConflict[];
  } = {}
) =>
  new ChangeRequestRefusedError({
    courseId: cr.courseId,
    changeRequestId: cr.id,
    branch: cr.branch,
    reason,
    state: cr.state,
    uncommittedChanges: more.uncommittedChanges ?? 0,
    conflicts: more.conflicts ?? [],
  });

const offTheTargetBranch = <A, E>(effect: Effect.Effect<A, E, ActingUser>) =>
  Effect.mapInputContext(effect, (context: Context.Context<ActingUser>) =>
    Context.omit(TargetBranch)(context)
  );

const refuseUnreadyBranch = (
  tx: Database,
  cr: ChangeRequestView,
  branch: { readonly id: string; readonly headCommitId: string | null },
  draftId: string
) =>
  Effect.gen(function* () {
    const pending = yield* pendingConflicts(tx, branch.id);
    const unresolved = pending.filter((c) => c.resolution === null);
    if (unresolved.length > 0) {
      return yield* refusal(cr, "unresolved-conflicts", {
        conflicts: unresolved.map((c) => ({
          id: c.id,
          rule: c.rule,
          kind: c.kind,
          lineageId: c.lineageId,
          label: c.label,
          field: c.field,
          base: JSON.stringify(c.base),
          ours: JSON.stringify(c.ours),
          theirs: JSON.stringify(c.theirs),
        })),
      });
    }
    if (pending.length > 0) return yield* refusal(cr, "pending-merge");
    const head = yield* snapshotOf(tx, branch.headCommitId);
    const draft = yield* loadTreeSnapshot(tx, draftId);
    const uncommitted = countChangedEntities(diffTrees(head, draft));
    if (uncommitted > 0) {
      return yield* refusal(cr, "uncommitted-changes", {
        uncommittedChanges: uncommitted,
      });
    }
  });

const mainBranchId = (tx: Database, courseId: string) =>
  Effect.flatMap(
    tryDb(() =>
      tx
        .select({ id: branches.id })
        .from(branches)
        .where(
          and(
            eq(branches.courseId, courseId),
            eq(branches.name, MAIN_BRANCH_NAME),
            eq(branches.state, "open")
          )
        )
    ),
    ([row]) =>
      row === undefined
        ? Effect.die(new Error(`Course ${courseId} has no main Branch`))
        : Effect.succeed(row.id)
  );

const mainDraftIdOf = (tx: Database, courseId: string) =>
  Effect.map(
    tryDb(() =>
      tx
        .select({ id: commits.id, hasChanges: commits.hasChanges })
        .from(commits)
        .where(and(eq(commits.repoId, courseId), isMainDraftRow))
        .limit(1)
    ),
    ([row]) => row ?? null
  );

const buildMergeCommit = (
  tx: Database,
  cr: ChangeRequestView,
  input: {
    readonly branchHead: string;
    readonly mergeBase: string | null;
    readonly mainHead: string | null;
  }
) =>
  Effect.gen(function* () {
    const maker = yield* ActingUser;
    const mainId = yield* mainBranchId(tx, cr.courseId);
    const name = yield* freeCommitName(tx, cr.courseId, `Merge ${cr.title}`);
    const [row] = yield* tryDb(() =>
      tx
        .insert(commits)
        .values({
          repoId: cr.courseId,
          name,
          description: `Merges Change Request "${cr.title}" from Branch "${cr.branch}" into main.`,
          commitState: "draft",
          branchId: mainId,
          madeById: maker.id,
        })
        .returning({ id: commits.id })
    );
    if (row === undefined) {
      return yield* Effect.die(new Error("the merge Commit was not inserted"));
    }
    yield* copyVersionIntoCommit(tx, {
      sourceId: input.branchHead,
      commitId: row.id,
      parentCommitId: input.mainHead,
    });
    const base = yield* snapshotOf(tx, input.mergeBase);
    const main = yield* snapshotOf(tx, input.mainHead);
    const ours = yield* loadTreeSnapshot(tx, row.id);
    const { merged, conflicts } = mergeTrees(base, ours, main);
    if (conflicts.length > 0) {
      return yield* refusal(cr, "conflicts-with-main", {
        conflicts: conflicts.map(toChangeRequestConflict),
      });
    }
    if (input.mainHead !== null && diffTrees(ours, merged).length > 0) {
      yield* applyMergedTree(tx, {
        draftId: row.id,
        ours,
        theirs: main,
        theirsVersionId: input.mainHead,
        merged,
      });
    }
    yield* tryDb(() =>
      tx
        .update(commits)
        .set({ commitState: "committed", hasChanges: false })
        .where(eq(commits.id, row.id))
    );
    yield* tryDb(() =>
      tx
        .update(branches)
        .set({ headCommitId: row.id })
        .where(eq(branches.id, mainId))
    );
    yield* tryDb(() =>
      tx
        .insert(commitParents)
        .values([
          ...(input.mainHead === null
            ? []
            : [{ commitId: row.id, parentId: input.mainHead, position: 0 }]),
          { commitId: row.id, parentId: input.branchHead, position: 1 },
        ])
    );
    return { id: row.id, main };
  });

const bringMainDraftAlong = (
  tx: Database,
  cr: ChangeRequestView,
  oldMain: Parameters<typeof diffTrees>[0],
  mergeCommitId: string
) =>
  Effect.gen(function* () {
    const draft = yield* mainDraftIdOf(tx, cr.courseId);
    if (draft === null) return;
    const ours = yield* loadTreeSnapshot(tx, draft.id);
    const theirs = yield* loadTreeSnapshot(tx, mergeCommitId);
    const { merged, conflicts } = mergeTrees(oldMain, ours, theirs);
    if (conflicts.length > 0) {
      return yield* refusal(cr, "main-draft-conflicts", {
        conflicts: conflicts.map(toChangeRequestConflict),
      });
    }
    if (diffTrees(ours, merged).length === 0) return;
    yield* applyMergedTree(tx, {
      draftId: draft.id,
      ours,
      theirs,
      theirsVersionId: mergeCommitId,
      merged,
    });
    yield* tryDb(() =>
      tx
        .update(commits)
        .set({ hasChanges: draft.hasChanges })
        .where(eq(commits.id, draft.id))
    );
  });

const mergeUnderLock = (
  tx: Database,
  changeRequestId: string,
  approvalNote: string | null
) =>
  Effect.gen(function* () {
    const found = yield* changeRequestNamed(tx, changeRequestId);
    yield* lockCourseForVersionMutation(tx, found.courseId);
    yield* authorize(tx, "change-request.merge", found.courseId);
    const cr = yield* changeRequestNamed(tx, changeRequestId);
    if (cr.state !== "open") return yield* refusal(cr, "not-open");
    if ((yield* ActingUser).kind === "agent" && approvalNote === null) {
      return yield* refusal(cr, "approval-note-required");
    }
    const { branch, draftId } = yield* openBranchNamed(
      tx,
      cr.courseId,
      cr.branch
    );
    yield* refuseWhileRecording(tx, branch, draftId);
    yield* refuseUnreadyBranch(tx, cr, branch, draftId);
    const mainHead = yield* mainBranchHeadId(tx, cr.courseId);
    const ahead = yield* commitsAheadOf(tx, branch.headCommitId, mainHead);
    if (branch.headCommitId === null || ahead === 0) {
      return yield* refusal(cr, "nothing-to-merge");
    }
    const mergeCommit = yield* buildMergeCommit(tx, cr, {
      branchHead: branch.headCommitId,
      mergeBase: branch.mergeBaseCommitId,
      mainHead,
    });
    yield* bringMainDraftAlong(tx, cr, mergeCommit.main, mergeCommit.id);
    const user = yield* ActingUser;
    yield* tryDb(() => tx.delete(commits).where(eq(commits.id, draftId)));
    yield* tryDb(() =>
      tx
        .update(branches)
        .set({ state: "merged", closedAt: sql`now()` })
        .where(eq(branches.id, branch.id))
    );
    yield* tryDb(() =>
      tx
        .update(changeRequests)
        .set({
          state: "merged",
          mergeCommitId: mergeCommit.id,
          mergedById: user.id,
          closedAt: sql`now()`,
        })
        .where(eq(changeRequests.id, cr.id))
    );
    return mergeCommit.id;
  });

export const mergeChangeRequest = Effect.fn("mergeChangeRequest")(function* (
  db: Database,
  changeRequestId: string,
  approvalNote: string | null = null
) {
  const note =
    approvalNote === null || approvalNote.trim() === ""
      ? null
      : approvalNote.trim();
  yield* withDbTransaction(db, (tx) =>
    asOneEdit(
      tx,
      offTheTargetBranch(mergeUnderLock(tx, changeRequestId, note)),
      (mergeCommitId) => [
        {
          kind: "change-request",
          id: changeRequestId,
          action: "merge",
          commitId: mergeCommitId,
          note,
        },
        {
          kind: "commit",
          id: mergeCommitId,
          action: "commit",
          commitId: mergeCommitId,
        },
      ]
    )
  );
  return yield* changeRequestNamed(db, changeRequestId);
});
