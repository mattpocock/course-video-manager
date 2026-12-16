import { and, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import { courseMembers } from "../db/schema.js";
import { users } from "../db/schema-user.js";
import {
  decide,
  isCourseAction,
  type Action,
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
  if (!decide(facts.subject, action, membership)) return yield* refused;
});

export const authorize = (
  db: Database,
  action: Action,
  courseId: string | null
) => decideFor(db, action, courseId);

export const authorizeOnAnyCourse = (db: Database, action: Action) =>
  decideFor(db, action, "any");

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
