import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import { courseMembers, courses } from "../db/schema.js";
import { users } from "../db/schema-user.js";
import { ActingUser } from "./acting-user.js";
import { authorize } from "./authorize.server.js";
import {
  CourseMemberRefusedError,
  NotFoundError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import { DrizzleService, type Database } from "./drizzle-service.server.js";
import { recordEdit } from "./edit-log.server.js";
import { withDbTransaction } from "./with-db-transaction.server.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

const grantors = alias(users, "grantor");

export interface CourseMember {
  readonly courseId: string;
  readonly courseName: string;
  readonly user: string;
  readonly displayName: string;
  readonly canMerge: boolean;
  readonly canPublish: boolean;
  readonly grantedBy: string;
  readonly grantedAt: Date;
}

export interface MemberRightsInput {
  readonly courseId: string;
  readonly person: string;
  readonly canMerge?: boolean;
  readonly canPublish?: boolean;
}

export interface PersonSummary {
  readonly name: string;
  readonly displayName: string;
}

export interface MembersPageCourse {
  readonly id: string;
  readonly name: string;
  readonly agentsMayMerge: boolean;
}

export type MembersPage =
  | {
      readonly kind: "manage";
      readonly course: MembersPageCourse;
      readonly members: ReadonlyArray<CourseMember>;
      readonly admins: ReadonlyArray<PersonSummary>;
      readonly addable: ReadonlyArray<PersonSummary>;
    }
  | { readonly kind: "read"; readonly course: MembersPageCourse };

export interface MemberInput {
  readonly courseId: string;
  readonly person: string;
}

export const createCourseMemberOperations = (db: Database) => {
  const memberRows = (tx: Database) =>
    tx
      .select({
        id: courseMembers.id,
        courseId: courseMembers.courseId,
        courseName: courses.name,
        user: users.name,
        displayName: users.displayName,
        canMerge: courseMembers.canMerge,
        canPublish: courseMembers.canPublish,
        grantedBy: grantors.name,
        grantedAt: courseMembers.grantedAt,
      })
      .from(courseMembers)
      .innerJoin(courses, eq(courses.id, courseMembers.courseId))
      .innerJoin(users, eq(users.id, courseMembers.userId))
      .innerJoin(grantors, eq(grantors.id, courseMembers.grantedById))
      .$dynamic();

  const toMember = ({
    id: _id,
    ...member
  }: CourseMember & { id: string }): CourseMember => member;

  const findCourse = (tx: Database, courseId: string) =>
    Effect.gen(function* () {
      const [course] = yield* tryDb(() =>
        tx
          .select({ id: courses.id })
          .from(courses)
          .where(eq(courses.id, courseId))
      );
      if (!course) {
        return yield* new NotFoundError({
          type: "course",
          params: { courseId },
          message: `No Course ${courseId}`,
        });
      }
      return course.id;
    });

  const findPerson = (tx: Database, courseId: string, person: string) =>
    Effect.gen(function* () {
      const [user] = yield* tryDb(() =>
        tx
          .select({ id: users.id, name: users.name, kind: users.kind })
          .from(users)
          .where(or(eq(users.id, person), eq(users.name, person)))
      );
      if (!user) {
        return yield* new NotFoundError({
          type: "user",
          params: { person },
          message: `No User ${person}`,
        });
      }
      if (user.kind !== "person") {
        return yield* new CourseMemberRefusedError({
          courseId,
          user: user.name,
          reason: "not-a-person",
        });
      }
      return user;
    });

  const findMembership = (tx: Database, courseId: string, userId: string) =>
    tryDb(() =>
      memberRows(tx).where(
        and(
          eq(courseMembers.courseId, courseId),
          eq(courseMembers.userId, userId)
        )
      )
    ).pipe(Effect.map(([row]) => row));

  const reread = (tx: Database, courseId: string, userId: string) =>
    findMembership(tx, courseId, userId).pipe(
      Effect.flatMap((row) =>
        row === undefined
          ? new UnknownDBServiceError({
              cause: "The Course Member row was not read back",
            })
          : Effect.succeed(toMember(row))
      )
    );

  const prepare = (tx: Database, courseId: string, person: string) =>
    Effect.gen(function* () {
      yield* authorize(tx, "members.manage", courseId);
      yield* findCourse(tx, courseId);
      const user = yield* findPerson(tx, courseId, person);
      const existing = yield* findMembership(tx, courseId, user.id);
      return { user, existing };
    });

  const addMember = Effect.fn("addMember")(function* (
    input: MemberRightsInput
  ) {
    const actor = yield* ActingUser;
    return yield* withDbTransaction(db, (tx) =>
      Effect.gen(function* () {
        const { user, existing } = yield* prepare(
          tx,
          input.courseId,
          input.person
        );
        if (existing) {
          return yield* new CourseMemberRefusedError({
            courseId: input.courseId,
            user: user.name,
            reason: "already-a-member",
          });
        }
        const [row] = yield* tryDb(() =>
          tx
            .insert(courseMembers)
            .values({
              courseId: input.courseId,
              userId: user.id,
              canMerge: input.canMerge ?? false,
              canPublish: input.canPublish ?? false,
              grantedById: actor.id,
            })
            .returning({ id: courseMembers.id })
        );
        if (!row) {
          return yield* new UnknownDBServiceError({
            cause: "The Course Member row was not returned",
          });
        }
        yield* recordEdit(tx, {
          kind: "course-member",
          id: row.id,
          action: "grant",
        });
        return yield* reread(tx, input.courseId, user.id);
      })
    );
  });

  const setMemberRights = Effect.fn("setMemberRights")(function* (
    input: MemberRightsInput
  ) {
    const actor = yield* ActingUser;
    return yield* withDbTransaction(db, (tx) =>
      Effect.gen(function* () {
        const { user, existing } = yield* prepare(
          tx,
          input.courseId,
          input.person
        );
        if (!existing) {
          return yield* new CourseMemberRefusedError({
            courseId: input.courseId,
            user: user.name,
            reason: "not-a-member",
          });
        }
        const next = {
          canMerge: input.canMerge ?? existing.canMerge,
          canPublish: input.canPublish ?? existing.canPublish,
        };
        const granted =
          (next.canMerge && !existing.canMerge) ||
          (next.canPublish && !existing.canPublish);
        const revoked =
          (!next.canMerge && existing.canMerge) ||
          (!next.canPublish && existing.canPublish);
        if (granted || revoked) {
          yield* tryDb(() =>
            tx
              .update(courseMembers)
              .set({
                ...next,
                grantedById: actor.id,
                grantedAt: sql`CURRENT_TIMESTAMP`,
              })
              .where(eq(courseMembers.id, existing.id))
          );
        }
        if (granted) {
          yield* recordEdit(tx, {
            kind: "course-member",
            id: existing.id,
            action: "grant",
          });
        }
        if (revoked) {
          yield* recordEdit(tx, {
            kind: "course-member",
            id: existing.id,
            action: "revoke",
          });
        }
        return yield* reread(tx, input.courseId, user.id);
      })
    );
  });

  const removeMember = Effect.fn("removeMember")(function* (
    input: MemberInput
  ) {
    return yield* withDbTransaction(db, (tx) =>
      Effect.gen(function* () {
        const { user, existing } = yield* prepare(
          tx,
          input.courseId,
          input.person
        );
        if (!existing) {
          return yield* new CourseMemberRefusedError({
            courseId: input.courseId,
            user: user.name,
            reason: "not-a-member",
          });
        }
        yield* recordEdit(tx, {
          kind: "course-member",
          id: existing.id,
          action: "revoke",
        });
        yield* tryDb(() =>
          tx.delete(courseMembers).where(eq(courseMembers.id, existing.id))
        );
        return toMember(existing);
      })
    );
  });

  const listMembers = Effect.fn("listMembers")(function* (filter: {
    readonly courseId?: string;
    readonly person?: string;
  }) {
    yield* authorize(db, "members.manage", filter.courseId ?? null);
    const rows = yield* tryDb(() =>
      memberRows(db)
        .where(
          and(
            filter.courseId === undefined
              ? undefined
              : eq(courseMembers.courseId, filter.courseId),
            filter.person === undefined
              ? undefined
              : or(eq(users.id, filter.person), eq(users.name, filter.person))
          )
        )
        .orderBy(asc(courses.name), asc(users.name))
    );
    return rows.map(toMember);
  });

  const membersPage = Effect.fn("membersPage")(function* (courseId: string) {
    yield* authorize(db, "course.read", courseId);
    const [course] = yield* tryDb(() =>
      db
        .select({
          id: courses.id,
          name: courses.name,
          agentsMayMerge: courses.agentsMayMerge,
        })
        .from(courses)
        .where(eq(courses.id, courseId))
    );
    if (!course) {
      return yield* new NotFoundError({
        type: "course",
        params: { courseId },
        message: `No Course ${courseId}`,
      });
    }
    const manages = yield* authorize(db, "members.manage", courseId).pipe(
      Effect.as(true),
      Effect.catchTag("NotAllowedError", () => Effect.succeed(false))
    );
    if (!manages) {
      const page: MembersPage = { kind: "read", course };
      return page;
    }
    const members = yield* listMembers({ courseId });
    const people = yield* tryDb(() =>
      db
        .select({
          name: users.name,
          displayName: users.displayName,
          isAdmin: users.isAdmin,
        })
        .from(users)
        .where(and(eq(users.kind, "person"), isNull(users.deactivatedAt)))
        .orderBy(asc(users.name))
    );
    const memberNames = new Set(members.map((m) => m.user));
    const summary = ({ name, displayName }: PersonSummary): PersonSummary => ({
      name,
      displayName,
    });
    const page: MembersPage = {
      kind: "manage",
      course,
      members,
      admins: people.filter((p) => p.isAdmin).map(summary),
      addable: people
        .filter((p) => !p.isAdmin && !memberNames.has(p.name))
        .map(summary),
    };
    return page;
  });

  return {
    addMember,
    setMemberRights,
    removeMember,
    listMembers,
    membersPage,
  };
};

export class CourseMemberOperationsService extends Effect.Service<CourseMemberOperationsService>()(
  "CourseMemberOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return createCourseMemberOperations(db);
    }),
  }
) {}
