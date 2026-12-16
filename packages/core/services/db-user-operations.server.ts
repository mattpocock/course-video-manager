import { eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import { users } from "../db/schema-user.js";
import { ActingUser, type User } from "./acting-user.js";
import { createApiTokenOperations } from "./db-api-token-operations.server.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import { DrizzleService, type Database } from "./drizzle-service.server.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });

const owners = alias(users, "owner");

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

  return { findActiveUser, resolveApiToken, whoami };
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
