import { and, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import { branchEditors, courseMembers, courses } from "../db/schema.js";
import { users } from "../db/schema-user.js";
import {
  AGENT_GATED_ACTIONS,
  decide,
  decideOnBranch,
  isCourseAction,
  type Action,
  type BranchAction,
  type BranchRole,
  type CourseSettings,
  type Rights,
  type Subject,
} from "../features/users/actions.js";
import { ActingUser } from "./acting-user.js";
import { NotAllowedError, UnknownDBServiceError } from "./db-service-errors.js";
import type { Database } from "./drizzle-service.server.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

const owners = alias(users, "owner");

interface Facts {
  readonly subject: Subject;
  readonly personId: string;
}

const factsOf = (db: Database, userId: string) =>
  tryDb(() =>
    db
      .select({ user: users, owner: owners })
      .from(users)
      .leftJoin(owners, eq(owners.id, users.ownerId))
      .where(eq(users.id, userId))
      .limit(1)
  ).pipe(
    Effect.map(([row]): Facts | null =>
      row === undefined
        ? null
        : {
            subject: {
              kind: row.user.kind,
              isAdmin: row.user.isAdmin,
              deactivated: row.user.deactivatedAt !== null,
              owner:
                row.owner === null
                  ? null
                  : {
                      isAdmin: row.owner.isAdmin,
                      deactivated: row.owner.deactivatedAt !== null,
                    },
            },
            personId: row.owner?.id ?? row.user.id,
          }
    )
  );

const membershipOf = (
  db: Database,
  personId: string,
  courseId: string | "any"
) =>
  tryDb(() =>
    db
      .select({
        canMerge: courseMembers.canMerge,
        canPublish: courseMembers.canPublish,
      })
      .from(courseMembers)
      .where(
        and(
          eq(courseMembers.userId, personId),
          courseId === "any" ? undefined : eq(courseMembers.courseId, courseId)
        )
      )
  ).pipe(
    Effect.map((rows): Rights | null => {
      const [row] = rows;
      if (row === undefined) return null;
      return courseId === "any" ? { canMerge: true, canPublish: true } : row;
    })
  );

const settingsOf = (db: Database, courseId: string | "any") =>
  courseId === "any"
    ? Effect.succeed<CourseSettings | null>({ agentsMayMerge: true })
    : tryDb(() =>
        db
          .select({ agentsMayMerge: courses.agentsMayMerge })
          .from(courses)
          .where(eq(courses.id, courseId))
          .limit(1)
      ).pipe(Effect.map(([row]): CourseSettings | null => row ?? null));

const decideFor = Effect.fn("authorize")(function* (
  db: Database,
  action: Action,
  courseId: string | null | "any"
) {
  const user = yield* ActingUser;
  const refused = new NotAllowedError({
    action,
    courseId: courseId === "any" ? null : courseId,
    user: user.name,
  });
  const facts = yield* factsOf(db, user.id);
  if (facts === null) return yield* refused;
  if (decide(facts.subject, action, null)) return;
  if (!isCourseAction(action) || courseId === null) return yield* refused;
  const membership = yield* membershipOf(db, facts.personId, courseId);
  const settings = yield* settingsOf(db, courseId);
  if (decide(facts.subject, action, membership, settings)) return;
  if (
    facts.subject.kind === "agent" &&
    AGENT_GATED_ACTIONS.has(action) &&
    settings?.agentsMayMerge === false
  ) {
    return yield* new NotAllowedError({
      action,
      courseId,
      user: user.name,
      reason: `${user.name} may not ${action === "publish" ? "publish" : "merge a Change Request"} on Course ${courseId}: it is an Agent, and the Course's "Agents may merge Change Requests" setting is off. An Admin turns it on with 'cvm course set --agents-may-merge on ${courseId}'; until then, a Person with ${action === "publish" ? "Can Publish publishes" : "Can Merge merges"} it.`,
    });
  }
  return yield* refused;
});

export const authorize = (
  db: Database,
  action: Action,
  courseId: string | null
) => decideFor(db, action, courseId);

export const authorizeOnAnyCourse = (db: Database, action: Action) =>
  decideFor(db, action, "any");

export interface BranchToAuthorize {
  readonly id: string;
  readonly courseId: string;
  readonly name: string;
  readonly ownerId: string | null;
}

const personOf = (db: Database, userId: string | null) =>
  userId === null
    ? Effect.succeed(null)
    : tryDb(() =>
        db
          .select({ id: users.id, ownerId: users.ownerId })
          .from(users)
          .where(eq(users.id, userId))
          .limit(1)
      ).pipe(Effect.map(([row]) => (row ? (row.ownerId ?? row.id) : null)));

const roleOn = (db: Database, branch: BranchToAuthorize, personId: string) =>
  Effect.gen(function* () {
    if ((yield* personOf(db, branch.ownerId)) === personId) {
      const owner: BranchRole = "owner";
      return owner;
    }
    const editors = yield* tryDb(() =>
      db
        .select({ userId: branchEditors.userId })
        .from(branchEditors)
        .innerJoin(users, eq(users.id, branchEditors.userId))
        .where(
          and(
            eq(branchEditors.branchId, branch.id),
            sql`coalesce(${users.ownerId}, ${users.id}) = ${personId}`
          )
        )
        .limit(1)
    );
    const role: BranchRole = editors.length > 0 ? "editor" : null;
    return role;
  });

const BRANCH_VERB: Record<Exclude<BranchAction, "branch.edit">, string> = {
  "branch.delete": "delete Branch",
  "branch.rename": "rename Branch",
  "branch.editor.manage": "manage the Branch Editors of",
};

export const authorizeBranch = Effect.fn("authorizeBranch")(function* (
  db: Database,
  action: BranchAction,
  branch: BranchToAuthorize
) {
  const user = yield* ActingUser;
  const refused = new NotAllowedError({
    action,
    courseId: branch.courseId,
    user: user.name,
    reason:
      action === "branch.edit"
        ? `${user.name} may not edit Branch "${branch.name}" of Course ${branch.courseId}: only its owner, its Branch Editors and Admins may`
        : `${user.name} may not ${BRANCH_VERB[action]} "${branch.name}" of Course ${branch.courseId}: only its owner and Admins may`,
  });
  const facts = yield* factsOf(db, user.id);
  if (facts === null) return yield* refused;
  const membership = yield* membershipOf(db, facts.personId, branch.courseId);
  const role = yield* roleOn(db, branch, facts.personId);
  if (!decideOnBranch(facts.subject, action, membership, role)) {
    return yield* refused;
  }
});

export const readableCourseIds = Effect.fn("readableCourseIds")(function* (
  db: Database
) {
  const user = yield* ActingUser;
  const facts = yield* factsOf(db, user.id);
  const none: ReadonlySet<string> = new Set();
  if (facts === null) return none;
  if (decide(facts.subject, "course.read", null)) return "all" as const;
  const anyMembership: Rights = { canMerge: false, canPublish: false };
  if (!decide(facts.subject, "course.read", anyMembership)) return none;
  const rows = yield* tryDb(() =>
    db
      .select({ courseId: courseMembers.courseId })
      .from(courseMembers)
      .where(eq(courseMembers.userId, facts.personId))
  );
  const readable: ReadonlySet<string> = new Set(rows.map((r) => r.courseId));
  return readable;
});
