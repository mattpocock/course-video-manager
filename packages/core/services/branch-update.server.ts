import { commitMessage } from "./commit-message.js";
import { and, eq, ne } from "drizzle-orm";
import { Effect } from "effect";
import {
  branches,
  commitParents,
  commits,
  conflicts as conflictRows,
} from "../db/schema.js";
import { ActingUser } from "./acting-user.js";
import { authorizeBranch } from "./authorize.server.js";
import { mainBranchHeadId, openBranchNamed } from "./branch-lookup.server.js";
import { MAIN_BRANCH_NAME } from "./commit.js";
import { copyVersionIntoCommit } from "./db-version-copy.server.js";
import {
  commitDraftThen,
  lockCourseForVersionMutation,
} from "./db-version-mutation.server.js";
import {
  conflictValues,
  pendingConflicts,
  type ConflictView,
} from "./conflict-operations.server.js";
import { recordEdit } from "./edit-log.server.js";
import { withDbTransaction } from "./with-db-transaction.server.js";
import {
  BranchUpdateRefusedError,
  type BranchUpdateRefusedReason,
  type BranchUpdateConflict,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import type { Database } from "./drizzle-service.server.js";
import { applyMergedTree } from "./merge-writer.server.js";
import { readBranchName } from "./target-branch.js";
import { diffTrees, EMPTY_TREE } from "./tree-diff.js";
import { mergeTrees } from "./tree-merge.js";
import { loadTreeSnapshot } from "./tree-snapshot.server.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

const snapshotOf = (db: Database, commitId: string | null) =>
  commitId === null
    ? Effect.succeed(EMPTY_TREE)
    : loadTreeSnapshot(db, commitId);

const refused = (
  courseId: string,
  branch: string,
  reason: BranchUpdateRefusedReason,
  more: {
    readonly uncommittedChanges?: number;
    readonly conflicts?: readonly BranchUpdateConflict[];
  } = {}
) =>
  new BranchUpdateRefusedError({
    courseId,
    branch,
    reason,
    uncommittedChanges: more.uncommittedChanges ?? 0,
    conflicts: more.conflicts ?? [],
  });

export const freeCommitName = (
  db: Database,
  courseId: string,
  wanted: string
) =>
  Effect.map(
    tryDb(() =>
      db
        .select({ name: commits.name })
        .from(commits)
        .where(
          and(eq(commits.repoId, courseId), ne(commits.commitState, "draft"))
        )
    ),
    (rows) => {
      const taken = new Set(rows.map((r) => r.name));
      if (!taken.has(wanted)) return wanted;
      let n = 2;
      while (taken.has(`${wanted} (${n})`)) n++;
      return `${wanted} (${n})`;
    }
  );

const mergeOf = (
  transaction: Database,
  courseId: string,
  name: string,
  headId: string | null
) =>
  Effect.gen(function* () {
    const { branch, draftId } = yield* openBranchNamed(
      transaction,
      courseId,
      name
    );
    const pending = yield* pendingConflicts(transaction, branch.id);
    if (pending.length > 0) {
      return yield* refused(courseId, name, "pending-merge", {
        conflicts: pending
          .filter((c) => c.resolution === null)
          .map((c) => ({
            id: c.id,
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
    const mainHead = yield* mainBranchHeadId(transaction, courseId);
    if (mainHead === null || mainHead === branch.mergeBaseCommitId) {
      return yield* refused(courseId, name, "up-to-date");
    }
    const ours = yield* loadTreeSnapshot(transaction, draftId);
    const head = yield* snapshotOf(transaction, headId);
    const uncommitted = diffTrees(head, ours);
    if (uncommitted.length > 0) {
      return yield* refused(courseId, name, "uncommitted-changes", {
        uncommittedChanges: uncommitted.length,
      });
    }
    const base = yield* snapshotOf(transaction, branch.mergeBaseCommitId);
    const theirs = yield* loadTreeSnapshot(transaction, mainHead);
    const { merged, conflicts } = mergeTrees(base, ours, theirs);
    const apply = applyMergedTree(transaction, {
      draftId,
      ours,
      theirs,
      theirsVersionId: mainHead,
      merged,
    });
    return { branch, mainHead, conflicts, apply };
  });

const storeConflicts = (db: Database, courseId: string, name: string) =>
  withDbTransaction(db, (tx) =>
    Effect.gen(function* () {
      yield* lockCourseForVersionMutation(tx, courseId);
      const { branch } = yield* openBranchNamed(tx, courseId, name);
      yield* authorizeBranch(tx, "branch.edit", branch);
      const merge = yield* mergeOf(tx, courseId, name, branch.headCommitId);
      if (merge.conflicts.length === 0) return null;
      const { edits } = yield* merge.apply;
      const rows = yield* tryDb(() =>
        tx
          .insert(conflictRows)
          .values(
            merge.conflicts.map((c) => ({
              ...conflictValues(c),
              branchId: branch.id,
              mergedCommitId: merge.mainHead,
            }))
          )
          .returning({ id: conflictRows.id })
      );
      for (const row of rows) {
        yield* recordEdit(tx, {
          kind: "conflict",
          id: row.id,
          action: "create",
        });
      }
      return {
        mergeBase: branch.mergeBaseCommitId,
        merging: merge.mainHead,
        changes: edits,
        conflicts: yield* pendingConflicts(tx, branch.id),
      };
    })
  );

export interface BranchUpdate {
  readonly branch: string;
  readonly commit: {
    readonly id: string;
    readonly name: string;
    readonly parents: readonly string[];
  } | null;
  readonly mergeBase: string | null;
  readonly merging: string;
  readonly changes: number;
  readonly conflicts: readonly ConflictView[];
}

export const updateBranchFromMain = Effect.fn("updateBranchFromMain")(
  function* (db: Database, courseId: string) {
    const name = yield* readBranchName;
    if (name === MAIN_BRANCH_NAME) {
      return yield* refused(courseId, name, "main");
    }
    yield* openBranchNamed(db, courseId, name);
    const stored = yield* storeConflicts(db, courseId, name);
    if (stored !== null) {
      const update: BranchUpdate = { branch: name, commit: null, ...stored };
      return update;
    }
    const commitName = yield* freeCommitName(
      db,
      courseId,
      `Update ${name} from main`
    );
    const user = yield* ActingUser;
    const { commit, merge } = yield* commitDraftThen(
      db,
      {
        courseId,
        message: commitMessage(
          commitName,
          `Merges main's head Commit into Branch "${name}".`
        ),
      },
      (transaction, copy) =>
        Effect.gen(function* () {
          const merge = yield* mergeOf(
            transaction,
            courseId,
            name,
            copy.parentCommitId
          );
          if (merge.conflicts.length > 0) {
            return yield* Effect.die(
              new Error("main moved into Conflicts mid-update; run it again")
            );
          }
          const { edits } = yield* merge.apply;
          const merged = {
            branchId: merge.branch.id,
            mainHead: merge.mainHead,
            edits,
          };
          const copied = yield* copyVersionIntoCommit(transaction, copy);
          yield* tryDb(() =>
            transaction.insert(commitParents).values({
              commitId: copy.commitId,
              parentId: merged.mainHead,
              position: 1,
            })
          );
          yield* tryDb(() =>
            transaction
              .update(branches)
              .set({ mergeBaseCommitId: merged.mainHead })
              .where(eq(branches.id, merged.branchId))
          );
          return { ...copied, merge: merged };
        }).pipe(Effect.provideService(ActingUser, user)),
      () => Effect.void
    );
    const parents = yield* tryDb(() =>
      db
        .select({ parentId: commitParents.parentId })
        .from(commitParents)
        .where(eq(commitParents.commitId, commit.id))
        .orderBy(commitParents.position)
    );
    const update: BranchUpdate = {
      branch: name,
      commit: {
        id: commit.id,
        name: commit.name,
        parents: parents.map((p) => p.parentId),
      },
      mergeBase: merge.mainHead,
      merging: merge.mainHead,
      changes: merge.edits,
      conflicts: [],
    };
    return update;
  }
);
