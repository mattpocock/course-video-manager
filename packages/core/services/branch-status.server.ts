import { sql } from "drizzle-orm";
import { Effect } from "effect";
import { commitParents } from "../db/schema.js";
import { authorize } from "./authorize.server.js";
import { mainBranchHeadId, openBranchRow } from "./branch-lookup.server.js";
import { MAIN_BRANCH_NAME } from "./commit.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import type { Database } from "./drizzle-service.server.js";
import { readBranchName } from "./target-branch.js";
import {
  countChangedEntities,
  diffTrees,
  EMPTY_TREE,
  type TreeChange,
} from "./tree-diff.js";
import { loadTreeSnapshot } from "./tree-snapshot.server.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export interface BranchStatus {
  readonly branchId: string;
  readonly courseId: string;
  readonly name: string;
  readonly head: string | null;
  readonly mergeBase: string | null;
  readonly mainHead: string | null;
  readonly uncommittedChanges: number;
  readonly commitsAhead: number;
  readonly mainMoved: boolean;
  readonly uncommitted: ReadonlyArray<TreeChange>;
}

const snapshotOf = (db: Database, commitId: string | null) =>
  commitId === null
    ? Effect.succeed(EMPTY_TREE)
    : loadTreeSnapshot(db, commitId);

const ancestors = (commitId: string) => sql`
  select ${commitId}::varchar as id
  union
  select cp.parent_id from ${commitParents} cp join walk on cp.commit_id = walk.id`;

export const commitsAheadOf = (
  db: Database,
  head: string | null,
  base: string | null
) => {
  if (head === null) return Effect.succeed(0);
  const notInBase =
    base === null
      ? sql``
      : sql`where id not in (with recursive walk(id) as (${ancestors(base)}) select id from walk)`;
  return tryDb(() =>
    db.execute<{ n: number }>(
      sql`with recursive walk(id) as (${ancestors(head)}) select count(*)::int as n from walk ${notInBase}`
    )
  ).pipe(Effect.map((result) => Number(result.rows[0]?.n ?? 0)));
};

const targetOf = Effect.fn("branchTarget")(function* (
  db: Database,
  courseId: string
) {
  yield* authorize(db, "course.read", courseId);
  const name = yield* readBranchName;
  const { branch, draftId } = yield* openBranchRow(db, courseId, name);
  const mainHead = yield* mainBranchHeadId(db, courseId);
  return { branch, draftId, mainHead };
});

export const branchStatus = Effect.fn("branchStatus")(function* (
  db: Database,
  courseId: string
) {
  const { branch, draftId, mainHead } = yield* targetOf(db, courseId);
  const head = yield* snapshotOf(db, branch.headCommitId);
  const uncommitted =
    draftId === null
      ? []
      : diffTrees(head, yield* loadTreeSnapshot(db, draftId));
  const isMain = branch.name === MAIN_BRANCH_NAME;
  const status: BranchStatus = {
    branchId: branch.id,
    courseId,
    name: branch.name,
    head: branch.headCommitId,
    mergeBase: branch.mergeBaseCommitId,
    mainHead,
    uncommittedChanges: countChangedEntities(uncommitted),
    commitsAhead: isMain
      ? 0
      : yield* commitsAheadOf(db, branch.headCommitId, mainHead),
    mainMoved: !isMain && branch.mergeBaseCommitId !== mainHead,
    uncommitted,
  };
  return status;
});

export const branchDiff = Effect.fn("branchDiff")(function* (
  db: Database,
  courseId: string
) {
  const { branch, mainHead } = yield* targetOf(db, courseId);
  const main = yield* snapshotOf(db, mainHead);
  const head = yield* snapshotOf(db, branch.headCommitId);
  return diffTrees(main, head);
});
