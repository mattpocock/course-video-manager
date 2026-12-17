import { and, asc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import { branches, commits, type BranchState } from "../db/schema.js";
import { users } from "../db/schema-user.js";
import { authorize } from "./authorize.server.js";
import { MAIN_BRANCH_NAME } from "./commit.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import { DrizzleService, type Database } from "./drizzle-service.server.js";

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

  return { listBranches, getBranch };
};

export class BranchOperationsService extends Effect.Service<BranchOperationsService>()(
  "BranchOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return createBranchOperations(db);
    }),
  }
) {}
