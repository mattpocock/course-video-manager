import { it } from "@effect/vitest";
import { sql } from "drizzle-orm";
import { Effect, Layer, TestClock } from "effect";
import { beforeAll, beforeEach, describe, expect } from "vitest";
import { ActingUser, type User } from "./acting-user.js";
import { CurrentLogin } from "./current-login.js";
import { nowMs, toDate } from "../features/time/clock.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { LoginOperationsService } from "./db-login-operations.server.js";
import {
  LOGIN_LINK_MS,
  UserOperationsService,
} from "./db-user-operations.server.js";
import { apiTokens } from "../db/schema-api-token.js";
import { users } from "../db/schema-user.js";
import { generateApiToken } from "../lib/api-token.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import {
  LEGACY_AGENT_USER_ID,
  LEGACY_AGENT_USER_NAME,
  MATT_USER_ID,
} from "../features/users/backfilled-users.js";

let testDb: TestDb;
let testLayer: Layer.Layer<LoginOperationsService | UserOperationsService>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  const db = Layer.succeed(DrizzleService, DrizzleService.make(testDb));
  testLayer = Layer.mergeAll(
    LoginOperationsService.Default,
    UserOperationsService.Default
  ).pipe(Layer.provide(db));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  await testDb.execute(
    sql`DELETE FROM "course-video-manager_user" WHERE owner_id IS NOT NULL AND id <> ${LEGACY_AGENT_USER_ID}`
  );
  await testDb.execute(
    sql`DELETE FROM "course-video-manager_user" WHERE id NOT IN (${MATT_USER_ID}, ${LEGACY_AGENT_USER_ID})`
  );
});

const START = toDate("2026-12-16T09:00:00Z").getTime();

const legacyAgent: User = {
  id: LEGACY_AGENT_USER_ID,
  name: LEGACY_AGENT_USER_NAME,
  displayName: "Legacy API Tokens",
  kind: "agent",
  owner: { id: MATT_USER_ID, name: "matt" },
  isAdmin: false,
};

const as = (user: User) =>
  Layer.merge(
    Layer.succeed(ActingUser, user),
    Layer.succeed(CurrentLogin, { loginId: null })
  );

const asMatt = as(ActingUser.mattUser);

const userOps = UserOperationsService;

const createPerson = (name: string) =>
  Effect.flatMap(userOps, (u) =>
    u.createPerson({ name, displayName: `Person ${name}` })
  ).pipe(Effect.provide(asMatt));

const redeem = (secret: string) =>
  Effect.flatMap(LoginOperationsService, (l) =>
    l.redeemLink(secret, { host: "box-a" })
  );

const resolves = (secret: string) =>
  Effect.flatMap(LoginOperationsService, (l) => l.resolveLogin(secret)).pipe(
    Effect.map((r) => r.status)
  );

const personUser = (id: string, name: string, isAdmin = false): User => ({
  id,
  name,
  displayName: name,
  kind: "person",
  owner: null,
  isAdmin,
});

describe("Creating a Person", () => {
  it.effect(
    "an Admin creates a Person and gets back a Login Link, good for 15 minutes, that redeems once into a CLI Login",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(START);
        const created = yield* createPerson("ada");
        expect(created.user).toMatchObject({
          name: "ada",
          displayName: "Person ada",
          kind: "person",
          owner: null,
          admin: false,
          active: true,
        });
        expect(created.loginLink.secret).toMatch(/^cvmlink_/);
        expect(created.loginLink.expiresAt.getTime()).toBe(
          START + LOGIN_LINK_MS
        );

        const redeemed = yield* redeem(created.loginLink.secret);
        expect(redeemed.user.name).toBe("ada");
        expect(redeemed.login).toMatchObject({ kind: "cli", where: "box-a" });
        expect(yield* resolves(redeemed.login.secret)).toBe("active");

        const again = yield* Effect.flip(redeem(created.loginLink.secret));
        expect(again._tag).toBe("NotFoundError");
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("a Login Link redeemed after 15 minutes is refused", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const created = yield* createPerson("ada");
      yield* TestClock.setTime(START + LOGIN_LINK_MS);
      const late = yield* Effect.flip(redeem(created.loginLink.secret));
      expect(late._tag).toBe("NotFoundError");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("a forged or malformed Login Link is refused", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const created = yield* createPerson("ada");
      const forged = created.loginLink.secret.slice(0, -2) + "xx";
      expect((yield* Effect.flip(redeem(forged)))._tag).toBe("NotFoundError");
      expect((yield* Effect.flip(redeem("nonsense")))._tag).toBe(
        "NotFoundError"
      );
      expect((yield* redeem(created.loginLink.secret)).user.name).toBe("ada");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("the desktop redeems a Login Link into a desktop Login", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const created = yield* createPerson("ada");
      const redeemed = yield* Effect.flatMap(LoginOperationsService, (l) =>
        l.redeemLinkOnDesktop(created.loginLink.secret, {
          where: "Firefox on Linux",
        })
      );
      expect(redeemed.login).toMatchObject({
        kind: "desktop",
        where: "Firefox on Linux",
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "refuses a taken name, an Agent-style name and a malformed one",
    () =>
      Effect.gen(function* () {
        yield* createPerson("ada");
        for (const name of ["ada", "matt", "matt/helper", "Ada Lovelace", ""]) {
          const refused = yield* Effect.flip(createPerson(name));
          expect(refused._tag).toBe("UserRefusedError");
        }
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "refuses a non-Admin Person, and an Agent even when its owner is an Admin",
    () =>
      Effect.gen(function* () {
        const ada = yield* createPerson("ada");
        for (const actor of [personUser(ada.user.id, "ada"), legacyAgent]) {
          const refused = yield* Effect.flip(
            Effect.flatMap(userOps, (u) =>
              u.createPerson({ name: "bob", displayName: "Bob" })
            ).pipe(Effect.provide(as(actor)))
          );
          expect(refused).toMatchObject({
            _tag: "NotAllowedError",
            action: "users.manage",
          });
        }
      }).pipe(Effect.provide(testLayer))
  );
});

describe("Login Links for an existing User", () => {
  it.effect(
    "an Admin makes a fresh one for a Person; an Agent's name is refused",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(START);
        yield* createPerson("ada");
        const link = yield* Effect.flatMap(userOps, (u) =>
          u.createLoginLink("ada")
        ).pipe(Effect.provide(asMatt));
        expect((yield* redeem(link.loginLink.secret)).user.name).toBe("ada");

        const agent = yield* Effect.flip(
          Effect.flatMap(userOps, (u) =>
            u.createLoginLink(LEGACY_AGENT_USER_NAME)
          ).pipe(Effect.provide(asMatt))
        );
        expect(agent._tag).toBe("UserRefusedError");

        const nobody = yield* Effect.flip(
          Effect.flatMap(userOps, (u) => u.createLoginLink("nobody")).pipe(
            Effect.provide(asMatt)
          )
        );
        expect(nobody._tag).toBe("NotFoundError");
      }).pipe(Effect.provide(testLayer))
  );
});

const insertAgentWithKey = (ownerId: string, ownerName: string) =>
  Effect.promise(async () => {
    const agentId = `agent_${ownerName}`;
    await testDb.insert(users).values({
      id: agentId,
      name: `${ownerName}/bot`,
      displayName: "Bot",
      kind: "agent",
      ownerId,
    });
    const token = generateApiToken();
    await testDb.insert(apiTokens).values({
      id: token.id,
      tokenHash: token.tokenHash,
      name: "box",
      ownerId: agentId,
      expiresAt: toDate(nowMs() + 24 * 60 * 60 * 1000),
    });
    return token.secret;
  });

const keyUser = (secret: string) =>
  Effect.flatMap(userOps, (u) => u.resolveApiToken(secret));

describe("Deactivating and reactivating", () => {
  it.effect(
    "ends every Login and Agent Key the User and their Agents hold; reactivating hands none back",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(nowMs());
        const ada = yield* createPerson("ada");
        const login = (yield* redeem(ada.loginLink.secret)).login.secret;
        const pending = yield* Effect.flatMap(userOps, (u) =>
          u.createLoginLink("ada")
        ).pipe(Effect.provide(asMatt));
        const key = yield* insertAgentWithKey(ada.user.id, "ada");
        expect((yield* keyUser(key))?.name).toBe("ada/bot");

        const deactivated = yield* Effect.flatMap(userOps, (u) =>
          u.deactivateUser("ada")
        ).pipe(Effect.provide(asMatt));
        expect(deactivated.active).toBe(false);

        expect(yield* resolves(login)).toBe("unknown");
        expect(yield* keyUser(key)).toBeNull();
        expect(
          (yield* Effect.flip(redeem(pending.loginLink.secret)))._tag
        ).toBe("NotFoundError");

        const reactivated = yield* Effect.flatMap(userOps, (u) =>
          u.reactivateUser("ada")
        ).pipe(Effect.provide(asMatt));
        expect(reactivated).toMatchObject({ name: "ada", active: true });
        expect(reactivated).not.toHaveProperty("loginLink");
        expect(yield* resolves(login)).toBe("unknown");
        expect(yield* keyUser(key)).toBeNull();
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "refuses an Admin deactivating or demoting themselves, and Admin on an Agent",
    () =>
      Effect.gen(function* () {
        const ops = yield* userOps;
        const refusals = [
          ops.deactivateUser("matt"),
          ops.setAdmin("matt", false),
          ops.setAdmin(LEGACY_AGENT_USER_NAME, true),
        ];
        for (const refused of refusals) {
          const error = yield* Effect.flip(
            refused.pipe(Effect.provide(asMatt))
          );
          expect(error._tag).toBe("UserRefusedError");
        }
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("an Admin makes another Person an Admin, and removes it", () =>
    Effect.gen(function* () {
      yield* createPerson("ada");
      const ops = yield* userOps;
      expect(
        (yield* ops.setAdmin("ada", true).pipe(Effect.provide(asMatt))).admin
      ).toBe(true);
      expect(
        (yield* ops.setAdmin("ada", false).pipe(Effect.provide(asMatt))).admin
      ).toBe(false);
    }).pipe(Effect.provide(testLayer))
  );
});

describe("Listing Users", () => {
  it.effect(
    "an Admin, or an Admin's Agent, lists every User; anyone else is refused",
    () =>
      Effect.gen(function* () {
        const ada = yield* createPerson("ada");
        const ops = yield* userOps;
        for (const actor of [ActingUser.mattUser, legacyAgent]) {
          const listed = yield* ops.listUsers().pipe(Effect.provide(as(actor)));
          expect(listed.map((u) => u.name)).toEqual([
            "ada",
            "matt",
            "matt/legacy",
          ]);
          expect(listed.find((u) => u.name === "matt/legacy")).toMatchObject({
            kind: "agent",
            owner: "matt",
            admin: false,
            active: true,
          });
        }
        const refused = yield* Effect.flip(
          ops
            .listUsers()
            .pipe(Effect.provide(as(personUser(ada.user.id, "ada"))))
        );
        expect(refused).toMatchObject({ _tag: "NotAllowedError" });
      }).pipe(Effect.provide(testLayer))
  );
});
