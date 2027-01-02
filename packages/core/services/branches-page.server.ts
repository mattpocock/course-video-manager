import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { Effect } from "effect";
import { branchEditors, branches, courses } from "../db/schema.js";
import { edits } from "../db/schema-edit.js";
import { users } from "../db/schema-user.js";
import { authorize, authorizeBranch } from "./authorize.server.js";
import { branchStatus } from "./branch-status.server.js";
import {
  changeRequestPage,
  changeRequestPrototypePage,
  changeRequestsByBranch,
} from "./change-request-page.server.js";
import { MAIN_BRANCH_NAME } from "./commit.js";
import {
  NotAllowedError,
  NotFoundError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import { DrizzleService, type Database } from "./drizzle-service.server.js";
import { TargetBranch } from "./target-branch.js";
import {
  describeChange,
  type BranchesPage,
  type ClosedBranchRow,
  type OpenBranchRow,
} from "./branches-page.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export const UNCOMMITTED_SHOWN = 20;

const courseNamed = (db: Database, courseId: string) =>
  tryDb(() =>
    db
      .select({ id: courses.id, name: courses.name })
      .from(courses)
      .where(eq(courses.id, courseId))
  ).pipe(
    Effect.flatMap(([course]) =>
      course === undefined
        ? Effect.fail(
            new NotFoundError({
              type: "branchesPage",
              params: { courseId },
              message: `No Course ${courseId}`,
            })
          )
        : Effect.succeed(course)
    )
  );

const branchesOf = (db: Database, courseId: string) =>
  tryDb(() =>
    db
      .select({
        id: branches.id,
        courseId: branches.courseId,
        name: branches.name,
        ownerId: branches.ownerId,
        owner: users.name,
        state: branches.state,
        createdAt: branches.createdAt,
        closedAt: branches.closedAt,
      })
      .from(branches)
      .leftJoin(users, eq(users.id, branches.ownerId))
      .where(
        and(
          eq(branches.courseId, courseId),
          ne(branches.name, MAIN_BRANCH_NAME)
        )
      )
      .orderBy(asc(branches.createdAt), asc(branches.name))
  );

const editorsByBranch = (db: Database, branchIds: readonly string[]) =>
  branchIds.length === 0
    ? Effect.succeed(new Map<string, string[]>())
    : tryDb(() =>
        db
          .select({ branchId: branchEditors.branchId, name: users.name })
          .from(branchEditors)
          .innerJoin(users, eq(users.id, branchEditors.userId))
          .where(inArray(branchEditors.branchId, [...branchIds]))
          .orderBy(asc(users.name))
      ).pipe(
        Effect.map((rows) => {
          const byBranch = new Map<string, string[]>();
          for (const row of rows) {
            byBranch.set(row.branchId, [
              ...(byBranch.get(row.branchId) ?? []),
              row.name,
            ]);
          }
          return byBranch;
        })
      );

const closersOf = (db: Database, branchIds: readonly string[]) =>
  branchIds.length === 0
    ? Effect.succeed(new Map<string, string>())
    : tryDb(() =>
        db
          .select({ branchId: edits.entityLineage, name: users.name })
          .from(edits)
          .innerJoin(users, eq(users.id, edits.userId))
          .where(
            and(
              eq(edits.entityKind, "branch"),
              ne(edits.action, "create"),
              inArray(edits.entityLineage, [...branchIds])
            )
          )
          .orderBy(desc(edits.at))
      ).pipe(
        Effect.map((rows) => {
          const closers = new Map<string, string>();
          for (const row of rows) {
            if (!closers.has(row.branchId)) closers.set(row.branchId, row.name);
          }
          return closers;
        })
      );

const may = <R>(
  check: Effect.Effect<void, NotAllowedError | UnknownDBServiceError, R>
) =>
  check.pipe(
    Effect.as(true),
    Effect.catchTag("NotAllowedError", () => Effect.succeed(false))
  );

const statusOf = (db: Database, courseId: string, name: string) =>
  Effect.provideService(
    branchStatus(db, courseId),
    TargetBranch,
    TargetBranch.named(name)
  );

export const branchesPage = Effect.fn("branchesPage")(function* (
  db: Database,
  courseId: string
) {
  yield* authorize(db, "course.read", courseId);
  const course = yield* courseNamed(db, courseId);
  const rows = yield* branchesOf(db, courseId);
  const openRows = rows.filter((r) => r.state === "open");
  const closedRows = rows.filter((r) => r.state !== "open");
  const editors = yield* editorsByBranch(
    db,
    openRows.map((r) => r.id)
  );
  const closers = yield* closersOf(
    db,
    closedRows.map((r) => r.id)
  );
  const changeRequests = yield* changeRequestsByBranch(db, courseId);

  const open: OpenBranchRow[] = [];
  for (const row of openRows) {
    const status = yield* statusOf(db, courseId, row.name);
    open.push({
      name: row.name,
      owner: row.owner,
      editors: editors.get(row.id) ?? [],
      createdAt: row.createdAt,
      uncommittedChanges: status.uncommittedChanges,
      uncommitted: status.uncommitted
        .slice(0, UNCOMMITTED_SHOWN)
        .map(describeChange),
      commitsAhead: status.commitsAhead,
      mainMoved: status.mainMoved,
      changeRequest: changeRequests.get(row.id) ?? null,
      canEdit: yield* may(authorizeBranch(db, "branch.edit", row)),
      canDelete: yield* may(authorizeBranch(db, "branch.delete", row)),
      canRename: yield* may(authorizeBranch(db, "branch.rename", row)),
      canManageEditors: yield* may(
        authorizeBranch(db, "branch.editor.manage", row)
      ),
    });
  }

  const closed: ClosedBranchRow[] = closedRows
    .map((row) => ({
      name: row.name,
      owner: row.owner,
      state:
        row.state === "merged" ? ("merged" as const) : ("deleted" as const),
      closedBy:
        closers.get(row.id) ?? changeRequests.get(row.id)?.mergedBy ?? null,
      closedAt: row.closedAt ?? row.createdAt,
      changeRequest: changeRequests.get(row.id) ?? null,
    }))
    .sort((a, b) => b.closedAt.valueOf() - a.closedAt.valueOf());

  const page: BranchesPage = {
    course,
    canCreate: yield* may(authorize(db, "branch.create", courseId)),
    open,
    closed,
  };
  return page;
});

export class BranchesPageService extends Effect.Service<BranchesPageService>()(
  "BranchesPageService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return {
        ofCourse: (courseId: string) => branchesPage(db, courseId),
        ofChangeRequest: (changeRequestId: string) =>
          changeRequestPage(db, changeRequestId),
        ofChangeRequestPrototype: (changeRequestId: string) =>
          changeRequestPrototypePage(db, changeRequestId),
      };
    }),
  }
) {}
