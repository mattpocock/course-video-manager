import { and, asc, eq } from "drizzle-orm";
import { Effect, Option } from "effect";
import { branches, commits } from "../db/schema.js";
import {
  BranchRefusedError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import type { Database } from "./drizzle-service.server.js";
import { MAIN_BRANCH_NAME } from "./commit.js";
import { targetBranch } from "./target-branch.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export type BranchRow = typeof branches.$inferSelect;

export const openBranchNames = (db: Database, courseId: string) =>
  tryDb(() =>
    db
      .select({ name: branches.name })
      .from(branches)
      .where(and(eq(branches.courseId, courseId), eq(branches.state, "open")))
      .orderBy(asc(branches.createdAt), asc(branches.name))
  ).pipe(
    Effect.map((rows) => {
      const names = rows.map((r) => r.name);
      return [
        ...names.filter((n) => n === "main"),
        ...names.filter((n) => n !== "main"),
      ];
    })
  );

export const branchRefused = (
  db: Database,
  courseId: string,
  branch: string,
  reason: BranchRefusedError["reason"]
) =>
  Effect.flatMap(openBranchNames(db, courseId), (openBranches) =>
    Effect.fail(
      new BranchRefusedError({ courseId, branch, reason, openBranches })
    )
  );

export const openBranchNamed = Effect.fn("openBranchNamed")(function* (
  db: Database,
  courseId: string,
  name: string
) {
  const open = yield* openBranchRow(db, courseId, name);
  if (open.draftId === null) {
    return yield* branchRefused(
      db,
      courseId,
      name,
      name === MAIN_BRANCH_NAME ? "main-read-only" : "closed"
    );
  }
  return { branch: open.branch, draftId: open.draftId };
});

export const openBranchRow = Effect.fn("openBranchRow")(function* (
  db: Database,
  courseId: string,
  name: string
) {
  const named = yield* tryDb(() =>
    db
      .select()
      .from(branches)
      .where(and(eq(branches.courseId, courseId), eq(branches.name, name)))
  );
  const branch = named.find((b) => b.state === "open");
  if (branch === undefined) {
    return yield* branchRefused(
      db,
      courseId,
      name,
      named.length > 0 ? "closed" : "unknown"
    );
  }
  if (branch.name === MAIN_BRANCH_NAME) {
    return { branch, draftId: null };
  }
  const [draft] = yield* tryDb(() =>
    db
      .select({ id: commits.id })
      .from(commits)
      .where(
        and(eq(commits.branchId, branch.id), eq(commits.commitState, "draft"))
      )
      .limit(1)
  );
  return { branch, draftId: draft?.id ?? null };
});

export const targetDraftOf = Effect.fn("targetDraftOf")(function* (
  db: Database,
  courseId: string
) {
  const target = yield* targetBranch;
  const name = Option.isSome(target) ? target.value.name : null;
  if (name === null) {
    return yield* branchRefused(db, courseId, "", "branch-required");
  }
  return yield* openBranchNamed(db, courseId, name);
});

export const mainBranchHeadId = (db: Database, courseId: string) =>
  tryDb(() =>
    db
      .select({ headCommitId: branches.headCommitId })
      .from(branches)
      .where(
        and(
          eq(branches.courseId, courseId),
          eq(branches.name, MAIN_BRANCH_NAME),
          eq(branches.state, "open")
        )
      )
  ).pipe(Effect.map(([row]) => row?.headCommitId ?? null));
