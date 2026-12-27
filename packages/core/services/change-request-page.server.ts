import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { courses } from "../db/schema.js";
import { ActingUser } from "./acting-user.js";
import { authorize } from "./authorize.server.js";
import { describeChange } from "./branches-page.js";
import { createChangeRequestOperations } from "./change-request-operations.server.js";
import type {
  BranchChangeRequest,
  ChangeRequestPage,
} from "./change-request-page.js";
import { changeRequestsOf, tryDb } from "./change-request-view.server.js";
import type {
  NotAllowedError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import type { Database } from "./drizzle-service.server.js";

const may = <R>(
  check: Effect.Effect<void, NotAllowedError | UnknownDBServiceError, R>
) =>
  check.pipe(
    Effect.as(true),
    Effect.catchTag("NotAllowedError", () => Effect.succeed(false))
  );

export const changeRequestPage = Effect.fn("changeRequestPage")(function* (
  db: Database,
  changeRequestId: string
) {
  const user = yield* ActingUser;
  const diff =
    yield* createChangeRequestOperations(db).diffChangeRequest(changeRequestId);
  const cr = diff.changeRequest;
  const [course] = yield* tryDb(() =>
    db
      .select({ id: courses.id, name: courses.name })
      .from(courses)
      .where(eq(courses.id, cr.courseId))
  );
  const open = cr.state === "open";
  const page: ChangeRequestPage = {
    course: course ?? { id: cr.courseId, name: cr.courseId },
    changeRequest: cr,
    changes: diff.changes.map(describeChange),
    preview: diff.preview,
    conflicts: diff.conflicts,
    canMerge:
      open && (yield* may(authorize(db, "change-request.merge", cr.courseId))),
    canClose:
      open &&
      (cr.author === user.name || (yield* may(authorize(db, "admin", null)))),
  };
  return page;
});

export const changeRequestsByBranch = (db: Database, courseId: string) =>
  Effect.map(changeRequestsOf(db, courseId, null), (rows) => {
    const byBranch = new Map<string, BranchChangeRequest>();
    for (const row of rows) {
      const known = byBranch.get(row.branchId);
      if (known !== undefined && known.state === "open") continue;
      if (known !== undefined && row.state !== "open") continue;
      byBranch.set(row.branchId, {
        id: row.id,
        title: row.title,
        state: row.state,
        mergeCommit: row.mergeCommit,
        mergedBy: row.mergedBy,
      });
    }
    return byBranch;
  });
