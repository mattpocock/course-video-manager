import { and, asc, eq, gt, inArray, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Clock, Effect } from "effect";
import { apiTokens } from "../db/schema-api-token.js";
import { loginLinks, logins } from "../db/schema-login.js";
import { users } from "../db/schema-user.js";
import type { UserKind } from "../db/schema-user.js";
import { toDate } from "../features/time/clock.js";
import { generateLoginLinkSecret } from "../lib/login-secret.server.js";
import { ActingUser, type User } from "./acting-user.js";
import { createApiTokenOperations } from "./db-api-token-operations.server.js";
import {
  NotAllowedError,
  NotFoundError,
  UnknownDBServiceError,
  UserRefusedError,
} from "./db-service-errors.js";
import { DrizzleService, type Database } from "./drizzle-service.server.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });

const owners = alias(users, "owner");

export const LOGIN_LINK_MS = 15 * 60 * 1000;

const PERSON_NAME = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;

export interface UserSummary {
  readonly id: string;
  readonly name: string;
  readonly displayName: string;
  readonly kind: UserKind;
  readonly owner: string | null;
  readonly admin: boolean;
  readonly active: boolean;
  readonly createdAt: Date;
  readonly deactivatedAt: Date | null;
}

export interface IssuedLoginLink {
  readonly user: UserSummary;
  readonly loginLink: { readonly secret: string; readonly expiresAt: Date };
}

const now = Effect.map(Clock.currentTimeMillis, (ms) => toDate(ms));

const toSummary = (
  row: typeof users.$inferSelect,
  ownerName: string | null
): UserSummary => ({
  id: row.id,
  name: row.name,
  displayName: row.displayName,
  kind: row.kind,
  owner: ownerName,
  admin: row.isAdmin,
  active: row.deactivatedAt === null,
  createdAt: row.createdAt,
  deactivatedAt: row.deactivatedAt,
});

const PERSON_ONLY_ADMIN =
  "Only an Admin, as a Person, manages Users and makes Login Links. An Agent never can, even one an Admin owns: run it as yourself (`cvm login`).";

const refused = (action: string, user: string, reason: string) =>
  new NotAllowedError({ action, courseId: null, user, reason });

const userNotFound = (name: string) =>
  new NotFoundError({
    type: "user",
    params: { name },
    message: `No User is named ${name}. 'cvm user list' lists them.`,
  });

export const createUserOperations = (db: Database) => {
  const findActiveUser = (id: string) =>
    Effect.gen(function* () {
      const [row] = yield* tryDb(() =>
        db
          .select({ user: users, owner: owners })
          .from(users)
          .leftJoin(owners, eq(owners.id, users.ownerId))
          .where(eq(users.id, id))
          .limit(1)
      );
      if (!row) return null;
      if (row.user.deactivatedAt !== null) return null;
      if (row.owner?.deactivatedAt) return null;
      return {
        id: row.user.id,
        name: row.user.name,
        displayName: row.user.displayName,
        kind: row.user.kind,
        owner: row.owner ? { id: row.owner.id, name: row.owner.name } : null,
        isAdmin: row.user.isAdmin,
      } satisfies User;
    });

  const resolveApiToken = (raw: string) =>
    Effect.gen(function* () {
      const token = yield* createApiTokenOperations(db).authenticate(raw);
      if (token === null) return null;
      return yield* findActiveUser(token.ownerId);
    });

  const whoami = () =>
    Effect.gen(function* () {
      return yield* ActingUser;
    });

  const requireAdminPerson = (action: string) =>
    Effect.gen(function* () {
      const user = yield* ActingUser;
      if (user.kind !== "person" || !user.isAdmin) {
        return yield* refused(action, user.name, PERSON_ONLY_ADMIN);
      }
      return user;
    });

  const requireAdmin = (action: string) =>
    Effect.gen(function* () {
      const user = yield* ActingUser;
      if (user.isAdmin) return user;
      if (user.owner !== null) {
        const owner = yield* findActiveUser(user.owner.id);
        if (owner?.isAdmin) return user;
      }
      return yield* refused(action, user.name, "Only an Admin lists Users.");
    });

  const findByName = (name: string) =>
    Effect.gen(function* () {
      const [row] = yield* tryDb(() =>
        db
          .select({ user: users, ownerName: owners.name })
          .from(users)
          .leftJoin(owners, eq(owners.id, users.ownerId))
          .where(eq(users.name, name))
          .limit(1)
      );
      if (!row) return yield* userNotFound(name);
      return row;
    });

  const issueLoginLink = (userId: string, createdByUserId: string, at: Date) =>
    Effect.gen(function* () {
      const generated = generateLoginLinkSecret();
      const expiresAt = toDate(at.getTime() + LOGIN_LINK_MS);
      yield* tryDb(() =>
        db.insert(loginLinks).values({
          id: generated.id,
          secretHash: generated.secretHash,
          userId,
          createdByUserId,
          createdAt: at,
          expiresAt,
        })
      );
      return { secret: generated.secret, expiresAt };
    });

  const createPerson = (params: {
    readonly name: string;
    readonly displayName: string;
  }) =>
    Effect.gen(function* () {
      const admin = yield* requireAdminPerson("users.manage");
      const name = params.name.trim();
      const displayName = params.displayName.trim() || name;
      if (!PERSON_NAME.test(name)) {
        return yield* new UserRefusedError({
          message: `"${name}" is not a Person's name: use 1 to 39 lowercase letters, digits and inner hyphens, such as "ada" or "ada-l". A name with a "/" is an Agent's.`,
        });
      }
      const at = yield* now;
      const [row] = yield* tryDb(() =>
        db
          .insert(users)
          .values({ name, displayName, kind: "person", createdAt: at })
          .onConflictDoNothing({ target: users.name })
          .returning()
      );
      if (!row) {
        return yield* new UserRefusedError({
          message: `A User named ${name} exists already. 'cvm user login-link ${name}' makes a new Login Link for them.`,
        });
      }
      const loginLink = yield* issueLoginLink(row.id, admin.id, at);
      return {
        user: toSummary(row, null),
        loginLink,
      } satisfies IssuedLoginLink;
    });

  const createLoginLink = (name: string) =>
    Effect.gen(function* () {
      const admin = yield* requireAdminPerson("login-link.create");
      const { user, ownerName } = yield* findByName(name);
      if (user.kind !== "person") {
        return yield* new UserRefusedError({
          message: `${name} is an Agent. A Login Link is for a Person; an Agent authenticates with an Agent Key.`,
        });
      }
      if (user.deactivatedAt !== null) {
        return yield* new UserRefusedError({
          message: `${name} is deactivated. Run 'cvm user reactivate ${name}' first.`,
        });
      }
      const loginLink = yield* issueLoginLink(user.id, admin.id, yield* now);
      return {
        user: toSummary(user, ownerName),
        loginLink,
      } satisfies IssuedLoginLink;
    });

  const listUsers = () =>
    Effect.gen(function* () {
      yield* requireAdmin("users.list");
      const rows = yield* tryDb(() =>
        db
          .select({ user: users, ownerName: owners.name })
          .from(users)
          .leftJoin(owners, eq(owners.id, users.ownerId))
          .orderBy(asc(users.name))
      );
      return rows.map((row) => toSummary(row.user, row.ownerName));
    });

  const refuseSelf = (actorId: string, targetId: string, what: string) =>
    actorId === targetId
      ? new UserRefusedError({
          message: `An Admin cannot ${what} themselves, so nobody is ever locked out. Ask another Admin.`,
        })
      : null;

  const deactivateUser = (name: string) =>
    Effect.gen(function* () {
      const admin = yield* requireAdminPerson("users.manage");
      const { user, ownerName } = yield* findByName(name);
      const self = refuseSelf(admin.id, user.id, "deactivate");
      if (self) return yield* self;
      const at = yield* now;
      const row = yield* tryDb(() =>
        db.transaction(async (tx) => {
          const agents = await tx
            .select({ id: users.id })
            .from(users)
            .where(eq(users.ownerId, user.id));
          const holders = [user.id, ...agents.map((a) => a.id)];
          await tx
            .update(logins)
            .set({ endedAt: at, endReason: "revoked" })
            .where(
              and(inArray(logins.userId, holders), isNull(logins.endedAt))
            );
          await tx
            .update(apiTokens)
            .set({ revokedAt: at })
            .where(
              and(
                inArray(apiTokens.ownerId, holders),
                isNull(apiTokens.revokedAt)
              )
            );
          await tx
            .update(loginLinks)
            .set({ expiresAt: at })
            .where(
              and(
                inArray(loginLinks.userId, holders),
                isNull(loginLinks.usedAt),
                gt(loginLinks.expiresAt, at)
              )
            );
          const [updated] = await tx
            .update(users)
            .set({ deactivatedAt: user.deactivatedAt ?? at })
            .where(eq(users.id, user.id))
            .returning();
          return updated;
        })
      );
      return toSummary(row ?? user, ownerName);
    });

  const reactivateUser = (name: string) =>
    Effect.gen(function* () {
      yield* requireAdminPerson("users.manage");
      const { user, ownerName } = yield* findByName(name);
      const [row] = yield* tryDb(() =>
        db
          .update(users)
          .set({ deactivatedAt: null })
          .where(eq(users.id, user.id))
          .returning()
      );
      return toSummary(row ?? user, ownerName);
    });

  const setAdmin = (name: string, admin: boolean) =>
    Effect.gen(function* () {
      const actor = yield* requireAdminPerson("users.manage");
      const { user, ownerName } = yield* findByName(name);
      if (user.kind !== "person") {
        return yield* new UserRefusedError({
          message: `${name} is an Agent. Only a Person can be an Admin; an Agent acts with its owner's rights.`,
        });
      }
      if (!admin) {
        const self = refuseSelf(actor.id, user.id, "remove Admin from");
        if (self) return yield* self;
      }
      const [row] = yield* tryDb(() =>
        db
          .update(users)
          .set({ isAdmin: admin })
          .where(eq(users.id, user.id))
          .returning()
      );
      return toSummary(row ?? user, ownerName);
    });

  return {
    findActiveUser,
    resolveApiToken,
    whoami,
    createPerson,
    createLoginLink,
    listUsers,
    deactivateUser,
    reactivateUser,
    setAdmin,
  };
};

export class UserOperationsService extends Effect.Service<UserOperationsService>()(
  "UserOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return createUserOperations(db);
    }),
  }
) {}
