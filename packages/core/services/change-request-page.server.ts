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
  ChangeRequestPrototypePage,
} from "./change-request-page.js";
import type { TreeSnapshot } from "./tree-diff.js";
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

const PLANNING_KINDS = new Set(["section", "lesson", "learningGoal"]);

const planningOnly = (tree: TreeSnapshot): TreeSnapshot => ({
  entities: tree.entities.filter((e) => PLANNING_KINDS.has(e.kind)),
  relations: tree.relations.filter((r) => r.kind === "learningGoalDependency"),
});

export const changeRequestPrototypePage = Effect.fn(
  "changeRequestPrototypePage"
)(function* (db: Database, changeRequestId: string) {
  const trees =
    yield* createChangeRequestOperations(db).changeRequestTrees(
      changeRequestId
    );
  const cr = trees.changeRequest;
  const [course] = yield* tryDb(() =>
    db
      .select({ id: courses.id, name: courses.name })
      .from(courses)
      .where(eq(courses.id, cr.courseId))
  );
  const page: ChangeRequestPrototypePage = {
    course: course ?? { id: cr.courseId, name: cr.courseId },
    changeRequest: cr,
    conflicts: trees.conflicts,
    main: planningOnly(trees.main),
    merged: planningOnly(trees.merged),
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
