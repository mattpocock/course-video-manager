import { and, asc, eq, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import {
  branchEditors,
  branches,
  commits,
  type BranchState,
} from "../db/schema.js";
import { users } from "../db/schema-user.js";
import { ActingUser } from "./acting-user.js";
import { authorize, authorizeBranch } from "./authorize.server.js";
import {
  branchRefused,
  mainBranchHeadId,
  openBranchNamed,
} from "./branch-lookup.server.js";
import { MAIN_BRANCH_NAME } from "./commit.js";
import { refuseWhileRecording } from "./branch-recording-guard.server.js";
import { branchDiff, branchStatus } from "./branch-status.server.js";
import { updateBranchFromMain } from "./branch-update.server.js";
import {
  createConflictOperations,
  type ConflictChoice,
} from "./conflict-operations.server.js";
import { createChangeRequestOperations } from "./change-request-operations.server.js";
import { copyVersionIntoCommit } from "./db-version-copy.server.js";
import { lockCourseForVersionMutation } from "./db-version-mutation.server.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import { recordEdit } from "./edit-log.server.js";
import { DrizzleService, type Database } from "./drizzle-service.server.js";
import { withDbTransaction } from "./with-db-transaction.server.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export interface BranchView {
  readonly id: string;
  readonly courseId: string;
  readonly name: string;
  readonly owner: string | null;
  readonly state: BranchState;
  readonly head: { readonly id: string; readonly name: string } | null;
  readonly mergeBase: string | null;
  readonly createdAt: Date;
  readonly closedAt: Date | null;
}

const heads = alias(commits, "head");

const branchRows = (db: Database) =>
  db
    .select({
      id: branches.id,
      courseId: branches.courseId,
      name: branches.name,
      owner: users.name,
      state: branches.state,
      headId: heads.id,
      headName: heads.name,
      mergeBase: branches.mergeBaseCommitId,
      createdAt: branches.createdAt,
      closedAt: branches.closedAt,
    })
    .from(branches)
    .leftJoin(users, eq(users.id, branches.ownerId))
    .leftJoin(heads, eq(heads.id, branches.headCommitId));

type BranchRow = Awaited<
  ReturnType<ReturnType<typeof branchRows>["where"]>
>[number];

const toView = (row: BranchRow): BranchView => ({
  id: row.id,
  courseId: row.courseId,
  name: row.name,
  owner: row.owner,
  state: row.state,
  head:
    row.headId === null || row.headName === null
      ? null
      : { id: row.headId, name: row.headName },
  mergeBase: row.mergeBase,
  createdAt: row.createdAt,
  closedAt: row.closedAt,
});

const insertedRow = <A>(insert: () => Promise<A[]>) =>
  Effect.flatMap(tryDb(insert), ([row]) =>
    row === undefined
      ? Effect.die(new Error("an insert returned no row"))
      : Effect.succeed(row)
  );

const refuseNewName = Effect.fn("refuseNewName")(function* (
  tx: Database,
  courseId: string,
  name: string
) {
  if (name === MAIN_BRANCH_NAME) {
    return yield* branchRefused(tx, courseId, name, "reserved-name");
  }
  if (!BRANCH_NAME.test(name)) {
    return yield* branchRefused(tx, courseId, name, "invalid-name");
  }
  yield* lockCourseForVersionMutation(tx, courseId);
  const [taken] = yield* tryDb(() =>
    tx
      .select({ id: branches.id })
      .from(branches)
      .where(
        and(
          eq(branches.courseId, courseId),
          eq(branches.name, name),
          eq(branches.state, "open")
        )
      )
  );
  if (taken !== undefined) {
    return yield* branchRefused(tx, courseId, name, "name-taken");
  }
});

export const createBranchOperations = (db: Database) => {
  const listBranches = Effect.fn("listBranches")(function* (courseId: string) {
    yield* authorize(db, "course.read", courseId);
    const rows = yield* tryDb(() =>
      branchRows(db)
        .where(eq(branches.courseId, courseId))
        .orderBy(
          sql`${branches.name} <> ${MAIN_BRANCH_NAME}`,
          sql`${branches.state} <> 'open'`,
          asc(branches.name),
          asc(branches.createdAt)
        )
    );
    return rows.map(toView);
  });

  const getBranch = Effect.fn("getBranch")(function* (branchId: string) {
    const [row] = yield* tryDb(() =>
      branchRows(db).where(eq(branches.id, branchId))
    );
    if (row === undefined) {
      return yield* new NotFoundError({
        type: "getBranch",
        params: { branchId },
        message: `No Branch ${branchId}`,
      });
    }
    yield* authorize(db, "course.read", row.courseId);
    return toView(row);
  });

  const viewOf = (tx: Database, branchId: string) =>
    tryDb(() => branchRows(tx).where(eq(branches.id, branchId))).pipe(
      Effect.flatMap(([row]) =>
        row === undefined
          ? Effect.die(new Error(`Branch ${branchId} vanished mid-write`))
          : Effect.succeed(toView(row))
      )
    );

  const createBranch = Effect.fn("createBranch")(function* (
    courseId: string,
    name: string
  ) {
    const owner = yield* ActingUser;
    return yield* withDbTransaction(db, (tx) =>
      Effect.gen(function* () {
        yield* authorize(tx, "branch.create", courseId);
        yield* refuseNewName(tx, courseId, name);
        const headId = yield* mainBranchHeadId(tx, courseId);
        const branch = yield* insertedRow(() =>
          tx
            .insert(branches)
            .values({
              courseId,
              name,
              ownerId: owner.id,
              headCommitId: headId,
              mergeBaseCommitId: headId,
            })
            .returning({ id: branches.id })
        );
        const draft = yield* insertedRow(() =>
          tx
            .insert(commits)
            .values({
              repoId: courseId,
              name,
              message: name,
              commitState: "draft",
              branchId: branch.id,
              madeById: owner.id,
            })
            .returning({ id: commits.id })
        );
        if (headId !== null) {
          yield* copyVersionIntoCommit(tx, {
            sourceId: headId,
            commitId: draft.id,
            parentCommitId: null,
          });
        }
        yield* recordEdit(tx, {
          kind: "branch",
          id: branch.id,
          action: "create",
        });
        return yield* viewOf(tx, branch.id);
      })
    );
  });

  const deleteBranch = Effect.fn("deleteBranch")(function* (
    courseId: string,
    name: string
  ) {
    return yield* withDbTransaction(db, (tx) =>
      Effect.gen(function* () {
        yield* authorize(tx, "course.read", courseId);
        yield* lockCourseForVersionMutation(tx, courseId);
        if (name === MAIN_BRANCH_NAME) {
          return yield* branchRefused(tx, courseId, name, "main");
        }
        const { branch, draftId } = yield* openBranchNamed(tx, courseId, name);
        yield* authorizeBranch(tx, "branch.delete", branch);
        yield* refuseWhileRecording(tx, branch, draftId);
        yield* tryDb(() =>
          tx
            .delete(commits)
            .where(
              and(
                eq(commits.branchId, branch.id),
                eq(commits.commitState, "draft")
              )
            )
        );
        yield* tryDb(() =>
          tx
            .update(branches)
            .set({ state: "deleted", closedAt: sql`now()` })
            .where(eq(branches.id, branch.id))
        );
        yield* recordEdit(tx, {
          kind: "branch",
          id: branch.id,
          action: "delete",
        });
        return yield* viewOf(tx, branch.id);
      })
    );
  });

  const renameBranch = Effect.fn("renameBranch")(function* (
    courseId: string,
    name: string,
    newName: string
  ) {
    return yield* withDbTransaction(db, (tx) =>
      Effect.gen(function* () {
        yield* authorize(tx, "course.read", courseId);
        if (name === MAIN_BRANCH_NAME) {
          return yield* branchRefused(tx, courseId, name, "main-renamed");
        }
        yield* lockCourseForVersionMutation(tx, courseId);
        const { branch } = yield* openBranchNamed(tx, courseId, name);
        yield* authorizeBranch(tx, "branch.rename", branch);
        if (newName === name) return yield* viewOf(tx, branch.id);
        yield* refuseNewName(tx, courseId, newName);
        yield* tryDb(() =>
          tx
            .update(branches)
            .set({ name: newName })
            .where(eq(branches.id, branch.id))
        );
        yield* tryDb(() =>
          tx
            .update(commits)
            .set({ name: newName, message: newName })
            .where(
              and(
                eq(commits.branchId, branch.id),
                eq(commits.commitState, "draft")
              )
            )
        );
        yield* recordEdit(tx, {
          kind: "branch",
          id: branch.id,
          action: "update",
          note: `renamed from "${name}"`,
        });
        return yield* viewOf(tx, branch.id);
      })
    );
  });

  const editorsOf = (tx: Database, branchId: string) =>
    tryDb(() =>
      tx
        .select({ name: users.name })
        .from(branchEditors)
        .innerJoin(users, eq(users.id, branchEditors.userId))
        .where(eq(branchEditors.branchId, branchId))
        .orderBy(asc(users.name))
    ).pipe(Effect.map((rows) => rows.map((r) => r.name)));

  const userNamed = (tx: Database, person: string) =>
    tryDb(() =>
      tx
        .select({ id: users.id })
        .from(users)
        .where(or(eq(users.id, person), eq(users.name, person)))
        .limit(1)
    ).pipe(
      Effect.flatMap(([row]) =>
        row === undefined
          ? Effect.fail(
              new NotFoundError({
                type: "user",
                params: { person },
                message: `No User ${person}`,
              })
            )
          : Effect.succeed(row.id)
      )
    );

  const changeEditors = (
    courseId: string,
    name: string,
    person: string,
    change: "add" | "remove"
  ) =>
    withDbTransaction(db, (tx) =>
      Effect.gen(function* () {
        const actor = yield* ActingUser;
        yield* authorize(tx, "course.read", courseId);
        if (name === MAIN_BRANCH_NAME) {
          return yield* branchRefused(tx, courseId, name, "main");
        }
        const { branch } = yield* openBranchNamed(tx, courseId, name);
        yield* authorizeBranch(tx, "branch.editor.manage", branch);
        const userId = yield* userNamed(tx, person);
        const changed = yield* tryDb(() =>
          change === "add"
            ? tx
                .insert(branchEditors)
                .values({ branchId: branch.id, userId, addedById: actor.id })
                .onConflictDoNothing()
                .returning({ userId: branchEditors.userId })
            : tx
                .delete(branchEditors)
                .where(
                  and(
                    eq(branchEditors.branchId, branch.id),
                    eq(branchEditors.userId, userId)
                  )
                )
                .returning({ userId: branchEditors.userId })
        );
        if (changed.length > 0) {
          yield* recordEdit(tx, {
            kind: "branch-editor",
            branchId: branch.id,
            userId,
            action: change === "add" ? "grant" : "revoke",
          });
        }
        const editors = yield* editorsOf(tx, branch.id);
        const result: BranchEditorsView = {
          branchId: branch.id,
          courseId,
          name: branch.name,
          editors,
        };
        return result;
      })
    );

  const addBranchEditor = Effect.fn("addBranchEditor")(function* (
    courseId: string,
    name: string,
    person: string
  ) {
    return yield* changeEditors(courseId, name, person, "add");
  });

  const removeBranchEditor = Effect.fn("removeBranchEditor")(function* (
    courseId: string,
    name: string,
    person: string
  ) {
    return yield* changeEditors(courseId, name, person, "remove");
  });

  const getBranchStatus = Effect.fn("getBranchStatus")(function* (
    courseId: string
  ) {
    return yield* branchStatus(db, courseId);
  });

  const getBranchDiff = Effect.fn("getBranchDiff")(function* (
    courseId: string
  ) {
    return yield* branchDiff(db, courseId);
  });

  const updateFromMain = Effect.fn("updateFromMain")(function* (
    courseId: string
  ) {
    return yield* updateBranchFromMain(db, courseId);
  });

  const conflictOps = createConflictOperations(db);

  const listConflicts = Effect.fn("listConflicts")(function* (
    courseId: string
  ) {
    return yield* conflictOps.listConflicts(courseId);
  });

  const resolveConflict = Effect.fn("resolveConflict")(function* (
    courseId: string,
    conflictId: string,
    choice: ConflictChoice
  ) {
    return yield* conflictOps.resolveConflict(courseId, conflictId, choice);
  });

  const changeRequestOps = createChangeRequestOperations(db);

  return {
    ...changeRequestOps,
    listBranches,
    getBranch,
    createBranch,
    deleteBranch,
    renameBranch,
    addBranchEditor,
    removeBranchEditor,
    getBranchStatus,
    getBranchDiff,
    updateFromMain,
    listConflicts,
    resolveConflict,
  };
};

const BRANCH_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;

export interface BranchEditorsView {
  readonly branchId: string;
  readonly courseId: string;
  readonly name: string;
  readonly editors: readonly string[];
}

export class BranchOperationsService extends Effect.Service<BranchOperationsService>()(
  "BranchOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return createBranchOperations(db);
    }),
  }
) {}
