import { and, eq, ne } from "drizzle-orm";
import { Effect } from "effect";
import { branches, commitParents, commits } from "../db/schema.js";
import { ActingUser } from "./acting-user.js";
import { mainBranchHeadId, openBranchNamed } from "./branch-lookup.server.js";
import { MAIN_BRANCH_NAME } from "./commit.js";
import { copyVersionIntoCommit } from "./db-version-copy.server.js";
import { commitDraftThen } from "./db-version-mutation.server.js";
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

const freeCommitName = (db: Database, courseId: string, wanted: string) =>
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

const mergeMainIntoDraft = (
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
    if (conflicts.length > 0) {
      return yield* refused(courseId, name, "conflicts", { conflicts });
    }
    const { edits } = yield* applyMergedTree(transaction, {
      draftId,
      ours,
      theirs,
      theirsVersionId: mainHead,
      merged,
    });
    return { branchId: branch.id, mainHead, edits };
  });

export interface BranchUpdate {
  readonly branch: string;
  readonly commit: {
    readonly id: string;
    readonly name: string;
    readonly parents: readonly string[];
  };
  readonly mergeBase: string;
  readonly changes: number;
}

export const updateBranchFromMain = Effect.fn("updateBranchFromMain")(
  function* (db: Database, courseId: string) {
    const name = yield* readBranchName;
    if (name === MAIN_BRANCH_NAME) {
      return yield* refused(courseId, name, "main");
    }
    yield* openBranchNamed(db, courseId, name);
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
        name: commitName,
        description: `Merges main's head Commit into Branch "${name}".`,
      },
      (transaction, copy) =>
        Effect.gen(function* () {
          const merged = yield* mergeMainIntoDraft(
            transaction,
            courseId,
            name,
            copy.parentCommitId
          );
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
      changes: merge.edits,
    };
    return update;
  }
);
