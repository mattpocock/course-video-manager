import { and, count, desc, eq, gt, isNotNull, isNull, lte } from "drizzle-orm";
import { Clock, Effect } from "effect";
import { toDate } from "../features/time/clock.js";
import { loginLinks, loginRequests, logins } from "../db/schema-login.js";
import { users } from "../db/schema-user.js";
import type { LoginEndReason, LoginKind } from "../db/schema-login.js";
import { tokenHashesMatch } from "../lib/api-token.server.js";
import {
  generateLoginSecret,
  generateRequestId,
  generateUserCode,
  hashSecret,
  normaliseUserCode,
  parseLoginLinkSecret,
  parseLoginSecret,
} from "../lib/login-secret.server.js";
import { ActingUser, type User } from "./acting-user.js";
import { CurrentLogin } from "./current-login.js";
import {
  LoginRequestLimitError,
  NotAllowedError,
  NotFoundError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import { createUserOperations } from "./db-user-operations.server.js";
import { DrizzleService, type Database } from "./drizzle-service.server.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export const LOGIN_REQUEST_MS = 10 * MINUTE_MS;

export const LOGIN_IDLE_MS = 90 * DAY_MS;

export const MAX_WAITING_LOGIN_REQUESTS = 20;

const USER_CODE_ATTEMPTS = 5;

export interface StartedLoginRequest {
  readonly userCode: string;
  readonly requestId: string;
  readonly expiresAt: Date;
}

export interface LoginRequestView {
  readonly userCode: string;
  readonly host: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly approved: boolean;
}

export interface LoginSummary {
  readonly id: string;
  readonly kind: LoginKind;
  readonly where: string;
  readonly createdAt: Date;
  readonly lastUsedAt: Date;
  readonly expiresAt: Date;
  readonly endedAt: Date | null;
  readonly endReason: LoginEndReason | null;
  readonly current: boolean;
}

export type LoginCollection =
  | { readonly status: "pending" }
  | {
      readonly status: "collected";
      readonly user: User;
      readonly login: LoginSummary & { readonly secret: string };
    };

export type LoginResolution =
  | { readonly status: "active"; readonly user: User; readonly loginId: string }
  | { readonly status: "expired" }
  | { readonly status: "unknown" };

const UNKNOWN: LoginResolution = { status: "unknown" };

const toSummary = (
  row: typeof logins.$inferSelect,
  currentLoginId: string | null
): LoginSummary => ({
  id: row.id,
  kind: row.kind,
  where: row.where,
  createdAt: row.createdAt,
  lastUsedAt: row.lastUsedAt,
  expiresAt: row.expiresAt,
  endedAt: row.endedAt,
  endReason: row.endReason,
  current: row.id === currentLoginId,
});

const toView = (row: typeof loginRequests.$inferSelect): LoginRequestView => ({
  userCode: row.userCode,
  host: row.host,
  createdAt: row.createdAt,
  expiresAt: row.expiresAt,
  approved: row.approvedByUserId !== null,
});

const requestNotFound = (userCode: string) =>
  new NotFoundError({
    type: "loginRequest",
    params: { userCode },
    message: `No Login Request is waiting with the code ${userCode}. It may have expired (they last 10 minutes), or been approved already.`,
  });

const collectNotFound = () =>
  new NotFoundError({
    type: "loginRequest",
    params: {},
    message:
      "That Login Request is gone: it expired, was collected already, or never existed. Run `cvm login` again.",
  });

const loginNotFound = (id: string) =>
  new NotFoundError({
    type: "login",
    params: { id },
    message: `You have no live Login ${id}.`,
  });

const linkNotFound = () =>
  new NotFoundError({
    type: "loginLink",
    params: {},
    message:
      "That Login Link is no good: it was used already, expired (a Login Link lasts 15 minutes), or never existed. Ask an Admin for a new one.",
  });

const now = Effect.map(Clock.currentTimeMillis, (ms) => toDate(ms));

export const createLoginOperations = (db: Database) => {
  const userOperations = createUserOperations(db);

  const startRequest = (params: { readonly host: string }) =>
    Effect.gen(function* () {
      const at = yield* now;
      yield* tryDb(() =>
        db.delete(loginRequests).where(lte(loginRequests.expiresAt, at))
      );
      const [waiting] = yield* tryDb(() =>
        db.select({ n: count() }).from(loginRequests)
      );
      if ((waiting?.n ?? 0) >= MAX_WAITING_LOGIN_REQUESTS) {
        return yield* new LoginRequestLimitError({
          message: `${MAX_WAITING_LOGIN_REQUESTS} Login Requests are already waiting for approval. They expire within 10 minutes: run \`cvm login\` again then.`,
        });
      }

      const requestId = generateRequestId();
      const expiresAt = toDate(at.getTime() + LOGIN_REQUEST_MS);
      for (let attempt = 0; attempt < USER_CODE_ATTEMPTS; attempt++) {
        const userCode = generateUserCode();
        const inserted = yield* tryDb(() =>
          db
            .insert(loginRequests)
            .values({
              requestHash: hashSecret(requestId),
              userCode,
              host: params.host.trim() || "unknown host",
              createdAt: at,
              expiresAt,
            })
            .onConflictDoNothing()
            .returning()
        );
        if (inserted.length > 0) {
          return {
            userCode,
            requestId,
            expiresAt,
          } satisfies StartedLoginRequest;
        }
      }
      return yield* Effect.die(
        new Error("could not find a free Login Request user code")
      );
    });

  const findWaiting = (userCode: string, at: Date) =>
    tryDb(() =>
      db
        .select()
        .from(loginRequests)
        .where(
          and(
            eq(loginRequests.userCode, normaliseUserCode(userCode)),
            gt(loginRequests.expiresAt, at)
          )
        )
        .limit(1)
    ).pipe(Effect.map(([row]) => row));

  const getRequest = (userCode: string) =>
    Effect.gen(function* () {
      const row = yield* findWaiting(userCode, yield* now);
      if (!row) return yield* requestNotFound(normaliseUserCode(userCode));
      return toView(row);
    });

  const approveRequest = (userCode: string) =>
    Effect.gen(function* () {
      const user = yield* ActingUser;
      const { loginId } = yield* CurrentLogin;
      if (user.kind !== "person") {
        return yield* new NotAllowedError({
          action: "login.approve",
          courseId: null,
          user: user.name,
          reason:
            "Only a Person can approve a Login Request. An Agent never can: ask the Person who owns it to approve it.",
        });
      }
      const code = normaliseUserCode(userCode);
      const at = yield* now;
      const [row] = yield* tryDb(() =>
        db
          .update(loginRequests)
          .set({
            approvedByUserId: user.id,
            approvedWithLoginId: loginId,
            approvedAt: at,
          })
          .where(
            and(
              eq(loginRequests.userCode, code),
              isNull(loginRequests.approvedByUserId),
              gt(loginRequests.expiresAt, at)
            )
          )
          .returning()
      );
      if (!row) return yield* requestNotFound(code);
      return toView(row);
    });

  const collect = (requestId: string, kind: LoginKind) =>
    Effect.gen(function* () {
      const at = yield* now;
      const requestHash = hashSecret(requestId);
      const generated = generateLoginSecret();
      const expiresAt = toDate(at.getTime() + LOGIN_IDLE_MS);

      const issued = yield* tryDb(() =>
        db.transaction(async (tx) => {
          const [taken] = await tx
            .delete(loginRequests)
            .where(
              and(
                eq(loginRequests.requestHash, requestHash),
                isNotNull(loginRequests.approvedByUserId),
                gt(loginRequests.expiresAt, at)
              )
            )
            .returning();
          if (!taken || taken.approvedByUserId === null) return null;
          const [login] = await tx
            .insert(logins)
            .values({
              id: generated.id,
              secretHash: generated.secretHash,
              userId: taken.approvedByUserId,
              kind,
              where: taken.host,
              createdAt: at,
              lastUsedAt: at,
              expiresAt,
            })
            .returning();
          return login ?? null;
        })
      );

      if (issued === null) {
        const [waiting] = yield* tryDb(() =>
          db
            .select({ requestHash: loginRequests.requestHash })
            .from(loginRequests)
            .where(
              and(
                eq(loginRequests.requestHash, requestHash),
                gt(loginRequests.expiresAt, at)
              )
            )
            .limit(1)
        );
        if (waiting) return { status: "pending" } satisfies LoginCollection;
        return yield* collectNotFound();
      }

      const user = yield* userOperations.findActiveUser(issued.userId);
      if (user === null) return yield* collectNotFound();
      return {
        status: "collected",
        user,
        login: { ...toSummary(issued, issued.id), secret: generated.secret },
      } satisfies LoginCollection;
    });

  const collectRequest = (requestId: string) => collect(requestId, "cli");

  const collectRequestOnDesktop = (requestId: string) =>
    collect(requestId, "desktop");

  const redeem = (
    secret: string,
    kind: LoginKind,
    where: string
  ): Effect.Effect<
    Extract<LoginCollection, { status: "collected" }>,
    NotFoundError | UnknownDBServiceError
  > =>
    Effect.gen(function* () {
      const parsed = parseLoginLinkSecret(secret.trim());
      if (parsed === null) return yield* linkNotFound();
      const at = yield* now;
      const generated = generateLoginSecret();

      const issued = yield* tryDb(() =>
        db.transaction(async (tx) => {
          const [link] = await tx
            .update(loginLinks)
            .set({ usedAt: at })
            .where(
              and(
                eq(loginLinks.id, parsed.id),
                eq(loginLinks.secretHash, parsed.secretHash),
                isNull(loginLinks.usedAt),
                gt(loginLinks.expiresAt, at)
              )
            )
            .returning();
          if (!link) return null;
          const [person] = await tx
            .select({ id: users.id })
            .from(users)
            .where(
              and(
                eq(users.id, link.userId),
                eq(users.kind, "person"),
                isNull(users.deactivatedAt)
              )
            )
            .limit(1);
          if (!person) return null;
          const [login] = await tx
            .insert(logins)
            .values({
              id: generated.id,
              secretHash: generated.secretHash,
              userId: person.id,
              kind,
              where: where.trim() || "unknown",
              createdAt: at,
              lastUsedAt: at,
              expiresAt: toDate(at.getTime() + LOGIN_IDLE_MS),
            })
            .returning();
          return login ?? null;
        })
      );
      if (issued === null) return yield* linkNotFound();

      const user = yield* userOperations.findActiveUser(issued.userId);
      if (user === null) return yield* linkNotFound();
      return {
        status: "collected",
        user,
        login: { ...toSummary(issued, issued.id), secret: generated.secret },
      } as const;
    });

  const redeemLink = (secret: string, params: { readonly host: string }) =>
    redeem(secret, "cli", params.host);

  const redeemLinkOnDesktop = (
    secret: string,
    params: { readonly where: string }
  ) => redeem(secret, "desktop", params.where);

  const resolveLogin = (raw: string) =>
    Effect.gen(function* () {
      const parsed = parseLoginSecret(raw);
      if (parsed === null) return UNKNOWN;
      const [row] = yield* tryDb(() =>
        db.select().from(logins).where(eq(logins.id, parsed.id)).limit(1)
      );
      if (!row) return UNKNOWN;
      if (!tokenHashesMatch(row.secretHash, parsed.secretHash)) return UNKNOWN;
      if (row.endedAt !== null) return UNKNOWN;

      const at = yield* now;
      if (row.expiresAt.getTime() <= at.getTime()) {
        const ended = yield* tryDb(() =>
          db
            .update(logins)
            .set({ endedAt: at, endReason: "expired" })
            .where(and(eq(logins.id, row.id), isNull(logins.endedAt)))
            .returning({ id: logins.id })
        );
        return ended.length > 0
          ? ({ status: "expired" } satisfies LoginResolution)
          : UNKNOWN;
      }

      const user = yield* userOperations.findActiveUser(row.userId);
      if (user === null) return UNKNOWN;

      yield* tryDb(() =>
        db
          .update(logins)
          .set({
            lastUsedAt: at,
            expiresAt: toDate(at.getTime() + LOGIN_IDLE_MS),
          })
          .where(eq(logins.id, row.id))
      );
      return {
        status: "active",
        user,
        loginId: row.id,
      } satisfies LoginResolution;
    });

  const listLogins = () =>
    Effect.gen(function* () {
      const user = yield* ActingUser;
      const { loginId } = yield* CurrentLogin;
      const at = yield* now;
      const rows = yield* tryDb(() =>
        db
          .select()
          .from(logins)
          .where(
            and(
              eq(logins.userId, user.id),
              isNull(logins.endedAt),
              gt(logins.expiresAt, at)
            )
          )
          .orderBy(desc(logins.createdAt))
      );
      return rows.map((row) => toSummary(row, loginId));
    });

  const end = (id: string, reason: LoginEndReason) =>
    Effect.gen(function* () {
      const user = yield* ActingUser;
      const { loginId } = yield* CurrentLogin;
      const at = yield* now;
      const [row] = yield* tryDb(() =>
        db
          .update(logins)
          .set({ endedAt: at, endReason: reason })
          .where(
            and(
              eq(logins.id, id),
              eq(logins.userId, user.id),
              isNull(logins.endedAt)
            )
          )
          .returning()
      );
      if (!row) return yield* loginNotFound(id);
      return toSummary(row, loginId);
    });

  const revokeLogin = (id: string) => end(id, "revoked");

  const logout = () =>
    Effect.gen(function* () {
      const { loginId } = yield* CurrentLogin;
      if (loginId === null) {
        return yield* new NotFoundError({
          type: "login",
          params: {},
          message:
            "This credential is not a Login, so there is nothing to log out. An Agent Key is revoked, not logged out.",
        });
      }
      return yield* end(loginId, "logout");
    });

  return {
    startRequest,
    getRequest,
    approveRequest,
    collectRequest,
    collectRequestOnDesktop,
    redeemLink,
    redeemLinkOnDesktop,
    resolveLogin,
    listLogins,
    revokeLogin,
    logout,
  };
};

export class LoginOperationsService extends Effect.Service<LoginOperationsService>()(
  "LoginOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return createLoginOperations(db);
    }),
  }
) {}
