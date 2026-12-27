import { and, desc, eq, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import {
  branches,
  changeRequests,
  type ChangeRequestState,
} from "../db/schema.js";
import { users } from "../db/schema-user.js";
import type { ChangeRequestConflict } from "./change-request-errors.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import type { Database } from "./drizzle-service.server.js";
import type { MergeConflict } from "./tree-merge.js";

export const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export interface ChangeRequestView {
  readonly id: string;
  readonly courseId: string;
  readonly branchId: string;
  readonly branch: string;
  readonly title: string;
  readonly description: string;
  readonly author: string;
  readonly state: ChangeRequestState;
  readonly mergeCommit: string | null;
  readonly mergedBy: string | null;
  readonly createdAt: Date;
  readonly closedAt: Date | null;
}

const authors = alias(users, "author");
const mergers = alias(users, "merger");

const viewRows = (db: Database, where: SQL | undefined) =>
  tryDb(() =>
    db
      .select({
        row: changeRequests,
        branch: branches.name,
        author: authors.name,
        mergedBy: mergers.name,
      })
      .from(changeRequests)
      .innerJoin(branches, eq(branches.id, changeRequests.branchId))
      .innerJoin(authors, eq(authors.id, changeRequests.authorId))
      .leftJoin(mergers, eq(mergers.id, changeRequests.mergedById))
      .where(where)
      .orderBy(desc(changeRequests.createdAt), desc(changeRequests.id))
  ).pipe(
    Effect.map((rows) =>
      rows.map(({ row, branch, author, mergedBy }): ChangeRequestView => ({
        id: row.id,
        courseId: row.courseId,
        branchId: row.branchId,
        branch,
        title: row.title,
        description: row.description,
        author,
        state: row.state,
        mergeCommit: row.mergeCommitId,
        mergedBy,
        createdAt: row.createdAt,
        closedAt: row.closedAt,
      }))
    )
  );

export const changeRequestsOf = (
  db: Database,
  courseId: string,
  state: ChangeRequestState | null
) =>
  viewRows(
    db,
    and(
      eq(changeRequests.courseId, courseId),
      state === null ? undefined : eq(changeRequests.state, state)
    )
  );

export const changeRequestNamed = (db: Database, id: string) =>
  Effect.flatMap(viewRows(db, eq(changeRequests.id, id)), ([view]) =>
    view === undefined
      ? Effect.fail(
          new NotFoundError({
            type: "changeRequest",
            params: { id },
            message: `No Change Request ${id}`,
          })
        )
      : Effect.succeed(view)
  );

export const toChangeRequestConflict = (
  conflict: MergeConflict
): ChangeRequestConflict => ({ id: null, ...conflict });
