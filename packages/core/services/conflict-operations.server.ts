import { and, asc, eq, isNull } from "drizzle-orm";
import { Effect } from "effect";
import { conflicts, type ConflictResolution } from "../db/schema.js";
import { users } from "../db/schema-user.js";
import { now } from "../features/time/clock.js";
import { ActingUser } from "./acting-user.js";
import { authorize, authorizeBranch } from "./authorize.server.js";
import { openBranchNamed } from "./branch-lookup.server.js";
import { MAIN_BRANCH_NAME } from "./commit.js";
import { lockCourseForVersionMutation } from "./db-version-mutation.server.js";
import {
  ConflictRefusedError,
  type ConflictRefusedReason,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import type { Database } from "./drizzle-service.server.js";
import { recordEdit } from "./edit-log.server.js";
import { applyMergedTree } from "./merge-writer.server.js";
import { isOwnedField } from "./merge-writer-rows.server.js";
import { readBranchName } from "./target-branch.js";
import {
  takeSide,
  takeValue,
  unwritable,
  type MergeConflict,
} from "./tree-merge-choice.js";
import { loadTreeSnapshot } from "./tree-snapshot.server.js";
import { withDbTransaction } from "./with-db-transaction.server.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

type ConflictRow = typeof conflicts.$inferSelect;

export interface ConflictView {
  readonly id: string;
  readonly rule: ConflictRow["rule"];
  readonly kind: string;
  readonly lineageId: string;
  readonly label: string;
  readonly field: string;
  readonly base: unknown;
  readonly ours: unknown;
  readonly theirs: unknown;
  readonly merging: string;
  readonly resolution: ConflictResolution | null;
  readonly resolvedValue: unknown;
  readonly resolvedBy: string | null;
  readonly resolvedAt: Date | null;
}

export type ConflictChoice =
  { readonly take: "ours" | "theirs" } | { readonly value: unknown };

const parsed = (value: string | null): unknown =>
  value === null ? null : JSON.parse(value);

const canonical = (value: unknown): string | null =>
  value === null || value === undefined ? null : JSON.stringify(value);

export const conflictValues = (conflict: MergeConflict) => ({
  rule: conflict.rule,
  entityKind: conflict.kind,
  lineageId: conflict.lineageId,
  label: conflict.label,
  field: conflict.field,
  base: parsed(conflict.base),
  ours: parsed(conflict.ours),
  theirs: parsed(conflict.theirs),
});

const toMergeConflict = (row: ConflictRow): MergeConflict | null => {
  const kind = row.entityKind;
  const known = [
    "section",
    "lesson",
    "video",
    "learningGoal",
    "clip",
    "chapter",
    "clipMockup",
    "thumbnail",
    "learningGoalDependency",
    "lessonDependency",
    "chapterLearningGoal",
  ] as const;
  const matched = known.find((k) => k === kind);
  if (matched === undefined) return null;
  return {
    rule: row.rule,
    kind: matched,
    lineageId: row.lineageId,
    label: row.label,
    field: row.field,
    base: canonical(row.base),
    ours: canonical(row.ours),
    theirs: canonical(row.theirs),
  };
};

const viewRows = (db: Database) =>
  db
    .select({ conflict: conflicts, resolvedBy: users.name })
    .from(conflicts)
    .leftJoin(users, eq(users.id, conflicts.resolvedById));

const toView = (row: {
  conflict: ConflictRow;
  resolvedBy: string | null;
}): ConflictView => ({
  id: row.conflict.id,
  rule: row.conflict.rule,
  kind: row.conflict.entityKind,
  lineageId: row.conflict.lineageId,
  label: row.conflict.label,
  field: row.conflict.field,
  base: row.conflict.base,
  ours: row.conflict.ours,
  theirs: row.conflict.theirs,
  merging: row.conflict.mergedCommitId,
  resolution: row.conflict.resolution,
  resolvedValue: row.conflict.resolvedValue,
  resolvedBy: row.resolvedBy,
  resolvedAt: row.conflict.resolvedAt,
});

export const pendingConflicts = (db: Database, branchId: string) =>
  tryDb(() =>
    viewRows(db)
      .where(
        and(eq(conflicts.branchId, branchId), isNull(conflicts.mergeCommitId))
      )
      .orderBy(asc(conflicts.createdAt), asc(conflicts.id))
  ).pipe(Effect.map((rows) => rows.map(toView)));

const refuse = (
  courseId: string,
  branch: string,
  conflictId: string,
  reason: ConflictRefusedReason,
  detail = ""
) => new ConflictRefusedError({ courseId, branch, conflictId, reason, detail });

const settle = (
  tx: Database,
  input: {
    readonly row: ConflictRow;
    readonly draftId: string;
    readonly choice: ConflictChoice;
    readonly refused: (
      reason: ConflictRefusedReason,
      detail: string
    ) => ConflictRefusedError;
  }
) =>
  Effect.gen(function* () {
    const { row, draftId, choice, refused } = input;
    if ("take" in choice && choice.take === "ours") return row.ours;
    const conflict = toMergeConflict(row);
    if (conflict === null) {
      return yield* refused("value", `unknown kind ${row.entityKind}`);
    }
    const draft = yield* loadTreeSnapshot(tx, draftId);
    const theirs = yield* loadTreeSnapshot(tx, row.mergedCommitId);
    let target = draft;
    let resolvedValue: unknown = row.theirs;
    if ("take" in choice) {
      target = takeSide(draft, conflict, theirs);
    } else {
      if (isOwnedField(row.entityKind, row.field)) {
        return yield* refused(
          "value",
          `${row.field} is rows of their own, so it takes ours or theirs`
        );
      }
      const valued = takeValue(draft, conflict, choice.value, theirs);
      if (!valued.ok) return yield* refused("value", valued.reason);
      target = valued.tree;
      resolvedValue = choice.value;
    }
    const why = unwritable(target, draft);
    if (why !== null) return yield* refused("unwritable", why);
    yield* applyMergedTree(tx, {
      draftId,
      ours: draft,
      theirs,
      theirsVersionId: row.mergedCommitId,
      merged: target,
    });
    return resolvedValue;
  });

export const createConflictOperations = (db: Database) => {
  const branchOf = (tx: Database, courseId: string, conflictId: string) =>
    Effect.gen(function* () {
      const name = yield* readBranchName;
      if (name === MAIN_BRANCH_NAME) {
        return yield* refuse(courseId, name, conflictId, "main");
      }
      return { name, ...(yield* openBranchNamed(tx, courseId, name)) };
    });

  const listConflicts = Effect.fn("listConflicts")(function* (
    courseId: string
  ) {
    yield* authorize(db, "course.read", courseId);
    const { branch } = yield* branchOf(db, courseId, "");
    return yield* pendingConflicts(db, branch.id);
  });

  const resolveConflict = Effect.fn("resolveConflict")(function* (
    courseId: string,
    conflictId: string,
    choice: ConflictChoice
  ) {
    const user = yield* ActingUser;
    return yield* withDbTransaction(db, (tx) =>
      Effect.gen(function* () {
        yield* lockCourseForVersionMutation(tx, courseId);
        const { name, branch, draftId } = yield* branchOf(
          tx,
          courseId,
          conflictId
        );
        yield* authorizeBranch(tx, "branch.edit", branch);
        const [row] = yield* tryDb(() =>
          tx
            .select()
            .from(conflicts)
            .where(
              and(
                eq(conflicts.id, conflictId),
                eq(conflicts.branchId, branch.id),
                isNull(conflicts.mergeCommitId)
              )
            )
            .for("update")
        );
        if (row === undefined) {
          return yield* refuse(courseId, name, conflictId, "unknown");
        }
        if (row.resolution !== null) {
          return yield* refuse(courseId, name, conflictId, "resolved");
        }
        const resolvedValue = yield* settle(tx, {
          row,
          draftId,
          choice,
          refused: (reason, detail) =>
            refuse(courseId, name, conflictId, reason, detail),
        });
        const resolution: ConflictResolution =
          "take" in choice ? choice.take : "edited";
        yield* tryDb(() =>
          tx
            .update(conflicts)
            .set({
              resolution,
              resolvedValue,
              resolvedById: user.id,
              resolvedAt: now(),
            })
            .where(eq(conflicts.id, conflictId))
        );
        yield* recordEdit(tx, {
          kind: "conflict",
          id: conflictId,
          action: "resolve",
        });
        const [view] = yield* tryDb(() =>
          viewRows(tx).where(eq(conflicts.id, conflictId))
        );
        if (view === undefined) {
          return yield* Effect.die(new Error("a resolved Conflict vanished"));
        }
        return toView(view);
      })
    );
  });

  return { listConflicts, resolveConflict };
};
