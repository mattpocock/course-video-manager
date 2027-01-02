import { and, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import {
  changeRequests,
  commitParents,
  type ChangeRequestState,
} from "../db/schema.js";
import { ActingUser } from "./acting-user.js";
import { authorize } from "./authorize.server.js";
import { mainBranchHeadId, openBranchNamed } from "./branch-lookup.server.js";
import {
  mergedOrderPreview,
  type PreviewNode,
} from "./change-request-preview.js";
import {
  ChangeRequestRefusedError,
  type ChangeRequestConflict,
  type ChangeRequestRefusedReason,
} from "./change-request-errors.js";
import { mergeChangeRequest } from "./change-request-merge.server.js";
import {
  changeRequestNamed,
  changeRequestsOf,
  toChangeRequestConflict,
  tryDb,
  type ChangeRequestView,
} from "./change-request-view.server.js";
import { MAIN_BRANCH_NAME } from "./commit.js";
import { lockCourseForVersionMutation } from "./db-version-mutation.server.js";
import { NotAllowedError } from "./db-service-errors.js";
import type { Database } from "./drizzle-service.server.js";
import { recordEdit } from "./edit-log.server.js";
import { readBranchName } from "./target-branch.js";
import { diffTrees, EMPTY_TREE, type TreeChange } from "./tree-diff.js";
import { mergeTrees } from "./tree-merge.js";
import { loadTreeSnapshot } from "./tree-snapshot.server.js";
import { withDbTransaction } from "./with-db-transaction.server.js";

export type { ChangeRequestView } from "./change-request-view.server.js";

export interface ChangeRequestDiff {
  readonly changeRequest: ChangeRequestView;
  readonly mainHead: string | null;
  readonly branchHead: string | null;
  readonly changes: ReadonlyArray<TreeChange>;
  readonly preview: ReadonlyArray<PreviewNode>;
  readonly conflicts: ReadonlyArray<ChangeRequestConflict>;
}

const snapshotOf = (db: Database, commitId: string | null) =>
  commitId === null
    ? Effect.succeed(EMPTY_TREE)
    : loadTreeSnapshot(db, commitId);

const refused = (
  courseId: string,
  branch: string,
  reason: ChangeRequestRefusedReason,
  changeRequestId: string | null = null
) =>
  new ChangeRequestRefusedError({
    courseId,
    changeRequestId,
    branch,
    reason,
    state: null,
    uncommittedChanges: 0,
    conflicts: [],
  });

const firstParentOf = (db: Database, commitId: string) =>
  Effect.map(
    tryDb(() =>
      db
        .select({ parentId: commitParents.parentId })
        .from(commitParents)
        .where(
          and(
            eq(commitParents.commitId, commitId),
            eq(commitParents.position, 0)
          )
        )
    ),
    ([row]) => row?.parentId ?? null
  );

const branchHeadOf = (db: Database, branchId: string) =>
  Effect.map(
    tryDb(() =>
      db.query.branches.findFirst({
        where: (b, { eq: is }) => is(b.id, branchId),
      })
    ),
    (row) => ({
      head: row?.headCommitId ?? null,
      mergeBase: row?.mergeBaseCommitId ?? null,
    })
  );

const noConflicts: ChangeRequestConflict[] = [];

export const createChangeRequestOperations = (db: Database) => {
  const openChangeRequest = Effect.fn("openChangeRequest")(function* (
    courseId: string,
    title: string,
    description: string
  ) {
    const name = yield* readBranchName;
    const id = yield* withDbTransaction(db, (tx) =>
      Effect.gen(function* () {
        const author = yield* ActingUser;
        yield* authorize(tx, "change-request.open", courseId);
        if (name === MAIN_BRANCH_NAME) {
          return yield* refused(courseId, name, "main");
        }
        if (title.trim() === "") {
          return yield* refused(courseId, name, "title");
        }
        yield* lockCourseForVersionMutation(tx, courseId);
        const { branch } = yield* openBranchNamed(tx, courseId, name);
        const [open] = yield* changeRequestsOf(tx, courseId, "open").pipe(
          Effect.map((rows) => rows.filter((r) => r.branchId === branch.id))
        );
        if (open !== undefined) {
          return yield* refused(courseId, name, "already-open", open.id);
        }
        const [row] = yield* tryDb(() =>
          tx
            .insert(changeRequests)
            .values({
              courseId,
              branchId: branch.id,
              title: title.trim(),
              description,
              authorId: author.id,
            })
            .returning({ id: changeRequests.id })
        );
        if (row === undefined) {
          return yield* Effect.die(
            new Error("a Change Request insert returned no row")
          );
        }
        yield* recordEdit(tx, {
          kind: "change-request",
          id: row.id,
          action: "create",
        });
        return row.id;
      })
    );
    return yield* changeRequestNamed(db, id);
  });

  const listChangeRequests = Effect.fn("listChangeRequests")(function* (
    courseId: string,
    state: ChangeRequestState | null
  ) {
    yield* authorize(db, "course.read", courseId);
    return yield* changeRequestsOf(db, courseId, state);
  });

  const getChangeRequest = Effect.fn("getChangeRequest")(function* (
    changeRequestId: string
  ) {
    const cr = yield* changeRequestNamed(db, changeRequestId);
    yield* authorize(db, "course.read", cr.courseId);
    return cr;
  });

  const changeRequestTrees = Effect.fn("changeRequestTrees")(function* (
    changeRequestId: string
  ) {
    const cr = yield* getChangeRequest(changeRequestId);
    if (cr.mergeCommit !== null) {
      const before = yield* firstParentOf(db, cr.mergeCommit);
      const main = yield* snapshotOf(db, before);
      const merged = yield* loadTreeSnapshot(db, cr.mergeCommit);
      return {
        changeRequest: cr,
        mainHead: before,
        branchHead: cr.mergeCommit,
        main,
        branch: merged,
        merged,
        conflicts: noConflicts,
      };
    }
    const { head, mergeBase } = yield* branchHeadOf(db, cr.branchId);
    const mainHead = yield* mainBranchHeadId(db, cr.courseId);
    const main = yield* snapshotOf(db, mainHead);
    const branch = yield* snapshotOf(db, head);
    const base = yield* snapshotOf(db, mergeBase);
    const { merged, conflicts } = mergeTrees(base, branch, main);
    return {
      changeRequest: cr,
      mainHead,
      branchHead: head,
      main,
      branch,
      merged,
      conflicts: conflicts.map(toChangeRequestConflict),
    };
  });

  const diffChangeRequest = Effect.fn("diffChangeRequest")(function* (
    changeRequestId: string
  ) {
    const trees = yield* changeRequestTrees(changeRequestId);
    const diff: ChangeRequestDiff = {
      changeRequest: trees.changeRequest,
      mainHead: trees.mainHead,
      branchHead: trees.branchHead,
      changes: diffTrees(trees.main, trees.branch),
      preview: mergedOrderPreview(trees.main, trees.merged),
      conflicts: trees.conflicts,
    };
    return diff;
  });

  const closeChangeRequest = Effect.fn("closeChangeRequest")(function* (
    changeRequestId: string
  ) {
    yield* withDbTransaction(db, (tx) =>
      Effect.gen(function* () {
        const user = yield* ActingUser;
        const found = yield* changeRequestNamed(tx, changeRequestId);
        yield* authorize(tx, "course.read", found.courseId);
        yield* lockCourseForVersionMutation(tx, found.courseId);
        const cr = yield* changeRequestNamed(tx, changeRequestId);
        const [row] = yield* tryDb(() =>
          tx
            .select({ authorId: changeRequests.authorId })
            .from(changeRequests)
            .where(eq(changeRequests.id, cr.id))
        );
        if (row?.authorId !== user.id) {
          yield* authorize(tx, "admin", null).pipe(
            Effect.mapError(
              () =>
                new NotAllowedError({
                  action: "change-request.close",
                  courseId: cr.courseId,
                  user: user.name,
                  reason: `${user.name} may not close Change Request ${cr.id}: only its author (${cr.author}) and Admins may`,
                })
            )
          );
        }
        if (cr.state !== "open") {
          return yield* new ChangeRequestRefusedError({
            courseId: cr.courseId,
            changeRequestId: cr.id,
            branch: cr.branch,
            reason: "not-open",
            state: cr.state,
            uncommittedChanges: 0,
            conflicts: [],
          });
        }
        yield* tryDb(() =>
          tx
            .update(changeRequests)
            .set({ state: "closed", closedAt: sql`now()` })
            .where(eq(changeRequests.id, cr.id))
        );
        yield* recordEdit(tx, {
          kind: "change-request",
          id: cr.id,
          action: "close",
        });
      })
    );
    return yield* changeRequestNamed(db, changeRequestId);
  });

  const mergeChangeRequestById = Effect.fn("mergeChangeRequestById")(function* (
    changeRequestId: string,
    approvalNote: string | null = null
  ) {
    return yield* mergeChangeRequest(db, changeRequestId, approvalNote);
  });

  return {
    openChangeRequest,
    listChangeRequests,
    getChangeRequest,
    diffChangeRequest,
    changeRequestTrees,
    mergeChangeRequest: mergeChangeRequestById,
    closeChangeRequest,
  };
};
