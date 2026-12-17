import { notInArray } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { toDate } from "@/packages/clock";
import { DrizzleService } from "@/services/drizzle-service.server";
import { LoginOperationsService } from "@/services/db-login-operations.server";
import { ActingUser, type User } from "@cvm/core/services/acting-user";
import { CurrentLogin } from "@cvm/core/services/current-login";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import {
  buildWriteLayer,
  makeRun,
  ndjson,
  one,
  seedWrite,
  stderrError,
  type RunResult,
  type WriteSeed,
} from "./cli-write-test-harness";

let testDb: TestDb;
let s: WriteSeed;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedWrite(testDb);
});

afterEach(async () => {
  await truncateAllTables(testDb);
  await testDb
    .delete(schema.users)
    .where(notInArray(schema.users.id, ["user_matt", "user_matt_legacy"]));
});

const ada: User = {
  id: "user_ada",
  name: "ada",
  displayName: "Ada",
  kind: "person",
  owner: null,
  isAdmin: false,
};

const addAda = () =>
  testDb.insert(schema.users).values({
    id: ada.id,
    name: ada.name,
    displayName: ada.displayName,
    kind: "person",
  });

const loginOf = (person: User) =>
  Effect.gen(function* () {
    const logins = yield* LoginOperationsService;
    const started = yield* logins.startRequest({ host: "box" });
    yield* logins
      .approveRequest(started.userCode)
      .pipe(
        Effect.provide(
          Layer.merge(
            Layer.succeed(ActingUser, person),
            Layer.succeed(CurrentLogin, { loginId: null })
          )
        )
      );
    const collected = yield* logins.collectRequest(started.requestId);
    if (collected.status !== "collected") throw new Error("not collected");
    return collected.login.secret;
  }).pipe(
    Effect.provide(
      LoginOperationsService.Default.pipe(
        Layer.provide(
          Layer.succeed(DrizzleService, DrizzleService.make(testDb))
        )
      )
    ),
    Effect.runPromise
  );

const cvm = (token?: string) =>
  makeRun(buildWriteLayer(testDb, token === undefined ? {} : { token }));

const ok = (result: RunResult) => {
  expect(result.stderr).toBe("");
  expect(result.exitCode).toBe(0);
  return result.stdout;
};

const refusal = (result: RunResult) => {
  expect(result.stdout).toBe("");
  return {
    exitCode: result.exitCode,
    error: stderrError<{ _tag: string; action?: string }>(result.stderr),
  };
};

const lines = <T>(stdout: string): T[] =>
  stdout
    .trim()
    .split("\n")
    .map((line) => one<T>(line));

interface CliKey {
  id: string;
  agent: string;
  name: string;
  secret?: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | "never";
  revokedAt: string | null;
}

describe("cvm agent and cvm agent-key", () => {
  it("lets a Person make an Agent and a key that acts as the Agent; revoking one key leaves the other working", async () => {
    const matt = cvm(await loginOf(ActingUser.mattUser));

    const agent = one<{ name: string; owner: string; kind: string }>(
      ok(await matt(["agent", "create", "robot"]))
    );
    expect(agent).toMatchObject({
      name: "matt/robot",
      owner: "matt",
      kind: "agent",
    });

    const first = one<CliKey>(
      ok(
        await matt([
          "agent-key",
          "create",
          "--expires",
          "30d",
          "matt/robot",
          "laptop",
        ])
      )
    );
    const second = one<CliKey>(
      ok(await matt(["agent-key", "create", "matt/robot", "ci"]))
    );
    expect(first.secret).toMatch(/^cvm_/);
    expect(first).toMatchObject({ agent: "matt/robot", name: "laptop" });
    const days = (key: CliKey) =>
      Math.round(
        (toDate(key.expiresAt).getTime() - toDate(key.createdAt).getTime()) /
          86_400_000
      );
    expect(days(first)).toBe(30);
    expect(days(second)).toBe(90);

    const robot = cvm(first.secret);
    expect(one(ok(await robot(["whoami"])))).toMatchObject({
      name: "matt/robot",
      kind: "agent",
      owner: "matt",
    });

    ok(
      await robot([
        "section",
        "create",
        "--course",
        s.courseId,
        "--title",
        "By the robot",
      ])
    );
    expect(
      ndjson(ok(await matt(["edit-log", "--user", "matt/robot"])))
    ).toEqual([
      expect.objectContaining({
        user: "matt/robot",
        kind: "section",
        action: "create",
      }),
    ]);

    const listed = lines<CliKey>(
      ok(await matt(["agent-key", "list", "matt/robot"]))
    );
    expect(listed.map((key) => key.name).sort()).toEqual(["ci", "laptop"]);
    expect(listed.every((key) => key.secret === undefined)).toBe(true);
    expect(listed.find((key) => key.name === "laptop")?.lastUsedAt).not.toBe(
      null
    );

    ok(await matt(["agent-key", "revoke", first.id]));
    expect(refusal(await robot(["whoami"])).exitCode).toBe(5);
    expect(one(ok(await cvm(second.secret)(["whoami"])))).toMatchObject({
      name: "matt/robot",
    });
  });

  it("makes a key that never expires with --expires never, which lists as never and keeps working", async () => {
    const matt = cvm(await loginOf(ActingUser.mattUser));
    ok(await matt(["agent", "create", "robot"]));

    const forever = one<CliKey>(
      ok(
        await matt([
          "agent-key",
          "create",
          "--expires",
          "never",
          "matt/robot",
          "forever",
        ])
      )
    );

    expect(forever.expiresAt).toBe("never");
    expect(one(ok(await cvm(forever.secret)(["whoami"])))).toMatchObject({
      name: "matt/robot",
    });
    expect(
      lines<CliKey>(ok(await matt(["agent-key", "list", "matt/robot"])))
    ).toEqual([
      expect.objectContaining({ name: "forever", expiresAt: "never" }),
    ]);
    expect(
      refusal(await matt(["agent-key", "create", "matt/robot", "forever"]))
        .exitCode
    ).toBe(3);
    expect(
      one<CliKey>(ok(await matt(["agent-key", "revoke", forever.id]))).expiresAt
    ).toBe("never");
    expect(refusal(await cvm(forever.secret)(["whoami"])).exitCode).toBe(5);
  });

  it("refuses an --expires that is neither days nor never, exit 2", async () => {
    const matt = cvm(await loginOf(ActingUser.mattUser));
    ok(await matt(["agent", "create", "robot"]));

    const bad = await matt([
      "agent-key",
      "create",
      "--expires",
      "forever",
      "matt/robot",
      "box",
    ]);

    expect(bad.exitCode).not.toBe(0);
    expect(bad.stderr).toContain("never");
  });

  it("refuses a second live key of the same name, exit 3", async () => {
    const matt = cvm(await loginOf(ActingUser.mattUser));
    ok(await matt(["agent", "create", "robot"]));
    ok(await matt(["agent-key", "create", "matt/robot", "laptop"]));

    const taken = refusal(
      await matt(["agent-key", "create", "matt/robot", "laptop"])
    );

    expect(taken.exitCode).toBe(3);
    expect(taken.error._tag).toBe("AgentRefusedError");
  });

  it("refuses an Agent making an Agent or a key, exit 10", async () => {
    const matt = cvm(await loginOf(ActingUser.mattUser));
    ok(await matt(["agent", "create", "robot"]));
    const agent = cvm();

    const makesAgent = refusal(await agent(["agent", "create", "other"]));
    const makesKey = refusal(
      await agent(["agent-key", "create", "matt/robot", "sneaky"])
    );

    expect(makesAgent.exitCode).toBe(10);
    expect(makesAgent.error).toMatchObject({
      _tag: "NotAllowedError",
      action: "agent.create",
    });
    expect(makesKey.exitCode).toBe(10);
    expect(makesKey.error).toMatchObject({
      _tag: "NotAllowedError",
      action: "agent-key.create",
    });
  });

  it("refuses a key from anyone but the Agent's owner, an Admin included, exit 10", async () => {
    await addAda();
    const matt = cvm(await loginOf(ActingUser.mattUser));
    const adaCli = cvm(await loginOf(ada));
    ok(await matt(["agent", "create", "robot"]));
    expect(one(ok(await adaCli(["agent", "create", "helper"])))).toMatchObject({
      name: "ada/helper",
      owner: "ada",
    });

    const notOwner = refusal(
      await adaCli(["agent-key", "create", "matt/robot", "mine"])
    );
    const admin = refusal(
      await matt(["agent-key", "create", "ada/helper", "mine"])
    );

    expect(notOwner.exitCode).toBe(10);
    expect(notOwner.error).toMatchObject({ action: "agent-key.create" });
    expect(admin.exitCode).toBe(10);
  });

  it("lets an Admin list and revoke another Person's keys, and nobody else", async () => {
    await addAda();
    const matt = cvm(await loginOf(ActingUser.mattUser));
    const adaCli = cvm(await loginOf(ada));
    ok(await matt(["agent", "create", "robot"]));
    ok(await adaCli(["agent", "create", "helper"]));
    const key = one<CliKey>(
      ok(await adaCli(["agent-key", "create", "ada/helper", "box"]))
    );
    const mattKey = one<CliKey>(
      ok(await matt(["agent-key", "create", "matt/robot", "box"]))
    );

    expect(
      refusal(await adaCli(["agent-key", "list", "matt/robot"])).exitCode
    ).toBe(10);
    expect(
      refusal(await adaCli(["agent-key", "revoke", mattKey.id])).exitCode
    ).toBe(10);
    expect(ndjson(ok(await matt(["agent-key", "list", "ada/helper"])))).toEqual(
      [expect.objectContaining({ id: key.id, name: "box" })]
    );
    ok(await matt(["agent-key", "revoke", key.id]));
    expect(refusal(await cvm(key.secret)(["whoami"])).exitCode).toBe(5);
  });

  it("lists a Person's own Agents, and an Admin every Agent", async () => {
    await addAda();
    const matt = cvm(await loginOf(ActingUser.mattUser));
    const adaCli = cvm(await loginOf(ada));
    ok(await matt(["agent", "create", "robot"]));
    ok(await adaCli(["agent", "create", "helper"]));

    const names = async (run: ReturnType<typeof cvm>) =>
      lines<{ name: string }>(ok(await run(["agent", "list"])))
        .map((agent) => agent.name)
        .sort();

    expect(await names(adaCli)).toEqual(["ada/helper"]);
    expect(await names(matt)).toEqual([
      "ada/helper",
      "matt/legacy",
      "matt/robot",
    ]);
  });

  it("keeps existing tokens working, listed as keys of matt/legacy", async () => {
    const legacy = cvm();
    expect(one(ok(await legacy(["whoami"])))).toMatchObject({
      name: "matt/legacy",
    });

    const keys = lines<CliKey>(
      ok(await legacy(["agent-key", "list", "matt/legacy"]))
    );

    expect(keys).toEqual([
      expect.objectContaining({
        agent: "matt/legacy",
        name: "cli test harness",
      }),
    ]);
  });
});
