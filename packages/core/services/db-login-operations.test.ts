import { it } from "@effect/vitest";
import { Effect, Layer, TestClock } from "effect";
import { beforeAll, beforeEach, describe, expect } from "vitest";
import { ActingUser, type User } from "./acting-user.js";
import { CurrentLogin } from "./current-login.js";
import { toDate } from "../features/time/clock.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  LoginOperationsService,
  MAX_WAITING_LOGIN_REQUESTS,
} from "./db-login-operations.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import {
  LEGACY_AGENT_USER_ID,
  LEGACY_AGENT_USER_NAME,
} from "../features/users/backfilled-users.js";

let testDb: TestDb;
let testLayer: Layer.Layer<LoginOperationsService>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = LoginOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const DAY_MS = 24 * 60 * 60 * 1000;
const START = toDate("2026-12-16T09:00:00Z").getTime();

const legacyAgent: User = {
  id: LEGACY_AGENT_USER_ID,
  name: LEGACY_AGENT_USER_NAME,
  displayName: "Legacy API Tokens",
  kind: "agent",
  owner: { id: ActingUser.mattUser.id, name: ActingUser.mattUser.name },
  isAdmin: false,
};

const as = (user: User, loginId: string | null = null) =>
  Layer.merge(
    Layer.succeed(ActingUser, user),
    Layer.succeed(CurrentLogin, { loginId })
  );

const logIn = Effect.gen(function* () {
  const logins = yield* LoginOperationsService;
  const started = yield* logins.startRequest({ host: "box-a" });
  yield* logins
    .approveRequest(started.userCode)
    .pipe(Effect.provide(as(ActingUser.mattUser)));
  const collected = yield* logins.collectRequest(started.requestId);
  if (collected.status !== "collected") throw new Error("not collected");
  return collected.login;
});

describe("Login Requests", () => {
  it.effect(
    "answer pending until approved, then the approving Person's Login, once",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(START);
        const logins = yield* LoginOperationsService;
        const started = yield* logins.startRequest({ host: "box-a" });
        expect(started.userCode).toMatch(
          /^[B-DF-HJ-NP-TV-XZ]{4}-[B-DF-HJ-NP-TV-XZ]{4}$/
        );

        expect(yield* logins.collectRequest(started.requestId)).toEqual({
          status: "pending",
        });
        expect(yield* logins.getRequest(started.userCode)).toMatchObject({
          host: "box-a",
          approved: false,
        });

        yield* logins
          .approveRequest(started.userCode.toLowerCase())
          .pipe(Effect.provide(as(ActingUser.mattUser)));
        const collected = yield* logins.collectRequest(started.requestId);
        expect(collected).toMatchObject({
          status: "collected",
          user: { name: "matt", kind: "person" },
          login: { kind: "cli", where: "box-a" },
        });

        const again = yield* Effect.flip(
          logins.collectRequest(started.requestId)
        );
        expect(again._tag).toBe("NotFoundError");
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "are gone after 10 minutes, and never answer to their user code",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(START);
        const logins = yield* LoginOperationsService;
        const started = yield* logins.startRequest({ host: "box-a" });

        const byCode = yield* Effect.flip(
          logins.collectRequest(started.userCode)
        );
        expect(byCode._tag).toBe("NotFoundError");

        yield* TestClock.adjust("10 minutes");
        const approve = yield* Effect.flip(
          logins
            .approveRequest(started.userCode)
            .pipe(Effect.provide(as(ActingUser.mattUser)))
        );
        expect(approve._tag).toBe("NotFoundError");
        const collect = yield* Effect.flip(
          logins.collectRequest(started.requestId)
        );
        expect(collect._tag).toBe("NotFoundError");
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuse an Agent's approval", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const logins = yield* LoginOperationsService;
      const started = yield* logins.startRequest({ host: "box-a" });

      const refused = yield* Effect.flip(
        logins
          .approveRequest(started.userCode)
          .pipe(Effect.provide(as(legacyAgent)))
      );
      expect(refused).toMatchObject({
        _tag: "NotAllowedError",
        action: "login.approve",
        courseId: null,
      });
      expect(yield* logins.collectRequest(started.requestId)).toEqual({
        status: "pending",
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "collected on the desktop, make a desktop Login that resolves as the approving Person",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(START);
        const logins = yield* LoginOperationsService;
        const started = yield* logins.startRequest({
          host: "Chrome on Windows",
        });
        expect(
          yield* logins.collectRequestOnDesktop(started.requestId)
        ).toEqual({ status: "pending" });
        yield* logins
          .approveRequest(started.userCode)
          .pipe(Effect.provide(as(ActingUser.mattUser)));

        const collected = yield* logins.collectRequestOnDesktop(
          started.requestId
        );
        if (collected.status !== "collected") throw new Error("pending");
        expect(collected.user.name).toBe(ActingUser.mattUser.name);
        expect(collected.login).toMatchObject({
          kind: "desktop",
          where: "Chrome on Windows",
        });
        expect(
          yield* logins.resolveLogin(collected.login.secret)
        ).toMatchObject({
          status: "active",
          user: { name: ActingUser.mattUser.name },
          loginId: collected.login.id,
        });
        expect(
          (yield* Effect.flip(
            logins.collectRequestOnDesktop(started.requestId)
          ))._tag
        ).toBe("NotFoundError");
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    `cap the number waiting at ${MAX_WAITING_LOGIN_REQUESTS}, and free a place as one expires`,
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(START);
        const logins = yield* LoginOperationsService;
        yield* logins.startRequest({ host: "first" });
        yield* TestClock.adjust("1 minute");
        for (let i = 1; i < MAX_WAITING_LOGIN_REQUESTS; i++) {
          yield* logins.startRequest({ host: `box-${i}` });
        }
        const refused = yield* Effect.flip(
          logins.startRequest({ host: "one too many" })
        );
        expect(refused._tag).toBe("LoginRequestLimitError");

        yield* TestClock.adjust("9 minutes");
        yield* logins.startRequest({ host: "after the first expired" });
      }).pipe(Effect.provide(testLayer))
  );
});

describe("resolving a Login", () => {
  it.effect(
    "renews one used on day 89, and refuses one idle for 90 days once, then as unknown",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(START);
        const logins = yield* LoginOperationsService;
        const login = yield* logIn;

        yield* TestClock.adjust(89 * DAY_MS);
        const renewed = yield* logins.resolveLogin(login.secret);
        expect(renewed).toMatchObject({
          status: "active",
          user: { name: "matt" },
          loginId: login.id,
        });

        yield* TestClock.adjust(89 * DAY_MS);
        expect((yield* logins.resolveLogin(login.secret)).status).toBe(
          "active"
        );

        yield* TestClock.adjust(90 * DAY_MS);
        expect(yield* logins.resolveLogin(login.secret)).toEqual({
          status: "expired",
        });
        expect(yield* logins.resolveLogin(login.secret)).toEqual({
          status: "unknown",
        });
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("answers unknown for a forged or malformed credential", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const logins = yield* LoginOperationsService;
      const login = yield* logIn;

      expect(yield* logins.resolveLogin(`${login.secret}x`)).toEqual({
        status: "unknown",
      });
      expect(yield* logins.resolveLogin("cvmlogin_nope")).toEqual({
        status: "unknown",
      });
    }).pipe(Effect.provide(testLayer))
  );
});

describe("ending a Login", () => {
  it.effect(
    "logout ends only the current Login; revoke reaches only your own",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(START);
        const logins = yield* LoginOperationsService;
        const a = yield* logIn;
        const b = yield* logIn;

        const listed = yield* logins
          .listLogins()
          .pipe(Effect.provide(as(ActingUser.mattUser, a.id)));
        expect(listed.map((l) => [l.id, l.current]).sort()).toEqual(
          [
            [a.id, true],
            [b.id, false],
          ].sort()
        );

        yield* logins
          .logout()
          .pipe(Effect.provide(as(ActingUser.mattUser, a.id)));
        expect((yield* logins.resolveLogin(a.secret)).status).toBe("unknown");
        expect((yield* logins.resolveLogin(b.secret)).status).toBe("active");

        const notYours = yield* Effect.flip(
          logins.revokeLogin(b.id).pipe(Effect.provide(as(legacyAgent)))
        );
        expect(notYours._tag).toBe("NotFoundError");

        yield* logins
          .revokeLogin(b.id)
          .pipe(Effect.provide(as(ActingUser.mattUser)));
        expect((yield* logins.resolveLogin(b.secret)).status).toBe("unknown");
      }).pipe(Effect.provide(testLayer))
  );
});
