import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { Clock, Effect, Layer } from "effect";
import nodeFs from "node:fs";
import os from "node:os";
import nodePath from "node:path";
import { sql } from "drizzle-orm";
import { DrizzleService } from "@/services/drizzle-service.server";
import { UserOperationsService } from "@/services/db-user-operations.server";
import * as schema from "@/db/schema";
import { generateApiToken } from "@cvm/core/lib/api-token.server";
import {
  LEGACY_AGENT_USER_ID,
  MATT_USER_ID,
} from "@cvm/core/features/users/backfilled-users";
import { nowMs, toDate } from "@/packages/clock";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import {
  TEST_API_BASE_URL,
  type RemoteHarnessOptions,
} from "./cli-remote-test-harness";
import {
  buildWriteLayer,
  makeRun,
  ndjson,
  type RunResult,
} from "./cli-write-test-harness";
import { makeTestCliOutput } from "./output";
import { printLoginLink } from "./commands/admin";
import { readSavedLogin } from "./saved-logins";
import { LOCAL_MACHINE_ENV_KEY } from "./env";

let testDb: TestDb;
const machines: string[] = [];

const newMachine = () => {
  const home = nodeFs.mkdtempSync(nodePath.join(os.tmpdir(), "cvm-user-"));
  machines.push(home);
  vi.stubEnv("HOME", home);
  return home;
};

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  await testDb.execute(
    sql`DELETE FROM "course-video-manager_user" WHERE owner_id IS NOT NULL AND id <> ${LEGACY_AGENT_USER_ID}`
  );
  await testDb.execute(
    sql`DELETE FROM "course-video-manager_user" WHERE id NOT IN (${MATT_USER_ID}, ${LEGACY_AGENT_USER_ID})`
  );
  newMachine();
});

afterEach(() => {
  vi.unstubAllEnvs();
  for (const home of machines.splice(0)) {
    nodeFs.rmSync(home, { recursive: true, force: true });
  }
});

const cli = (options: RemoteHarnessOptions = {}) =>
  makeRun(buildWriteLayer(testDb, options));

const parsed = (text: string): unknown => JSON.parse(text);

const json = <T>(text: string): T => JSON.parse(text) as T;

const loginLinkIn = (result: RunResult): string =>
  json<{ loginLink: string }>(result.stdout).loginLink;

const failure = (r: RunResult): unknown =>
  parsed(r.stderr.trim().split("\n").at(-1) ?? "");

const consoleLoginLink = async (name: string) => {
  const out = makeTestCliOutput();
  await Effect.runPromise(
    printLoginLink(name).pipe(
      Effect.provide(
        Layer.mergeAll(
          out.layer,
          UserOperationsService.Default.pipe(
            Layer.provide(
              Layer.succeed(DrizzleService, DrizzleService.make(testDb))
            )
          )
        )
      )
    )
  );
  return json<{ loginLink: string; name: string }>(out.stdout());
};

const logInWithLink = async (
  link: string,
  options: RemoteHarnessOptions = {}
) => {
  const result = await cli(options)(["login", "--link", link]);
  return { result, secret: readSavedLogin(TEST_API_BASE_URL)?.secret ?? "" };
};

const mattLogin = async () =>
  (await logInWithLink((await consoleLoginLink("matt")).loginLink)).secret;

const whoami = async (token: string) => cli({ token })(["whoami"]);

describe("an Admin adds a Person, who gets in with a Login Link", () => {
  it("creates the Person, the Person redeems the link, and whoami shows them", async () => {
    const matt = await mattLogin();

    const created = await cli({ token: matt })([
      "user",
      "create",
      "--display-name",
      "Ada Lovelace",
      "ada",
    ]);
    expect(created.exitCode).toBe(0);
    const out = json<{ loginLink: string }>(created.stdout);
    expect(out).toMatchObject({
      name: "ada",
      displayName: "Ada Lovelace",
      kind: "person",
      admin: false,
      active: true,
    });
    expect(out.loginLink).toMatch(/\/login-links\/cvmlink_/);
    expect(created.stderr).toContain("cvm login --link");

    newMachine();
    const { result, secret } = await logInWithLink(out.loginLink);
    expect(result.exitCode).toBe(0);
    expect(parsed(result.stdout)).toMatchObject({ user: "ada" });

    const me = await whoami(secret);
    expect(me.exitCode).toBe(0);
    expect(parsed(me.stdout)).toMatchObject({
      name: "ada",
      displayName: "Ada Lovelace",
      kind: "person",
      admin: false,
    });

    const listed = await cli({ token: matt })(["user", "list"]);
    expect(ndjson(listed.stdout)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "ada", kind: "person", active: true }),
      ])
    );
  });

  it("refuses a second use of a link, an expired one and an Agent's name", async () => {
    const matt = await mattLogin();
    const created = await cli({ token: matt })([
      "user",
      "create",
      "--display-name",
      "Ada",
      "ada",
    ]);
    const { loginLink } = json<{ loginLink: string }>(created.stdout);
    expect((await logInWithLink(loginLink)).result.exitCode).toBe(0);

    newMachine();
    const second = await logInWithLink(loginLink);
    expect(second.result.exitCode).toBe(2);
    expect(failure(second.result)).toMatchObject({ _tag: "NotFoundError" });
    expect(readSavedLogin(TEST_API_BASE_URL)).toBeUndefined();

    let now = nowMs();
    const clock: Clock.Clock = {
      ...Clock.make(),
      unsafeCurrentTimeMillis: () => now,
      currentTimeMillis: Effect.sync(() => now),
      unsafeCurrentTimeNanos: () => BigInt(now) * 1_000_000n,
      currentTimeNanos: Effect.sync(() => BigInt(now) * 1_000_000n),
    };
    const fresh = await cli({ token: matt, clock })([
      "user",
      "login-link",
      "ada",
    ]);
    expect(fresh.exitCode).toBe(0);
    now += 15 * 60 * 1000;
    const late = await logInWithLink(loginLinkIn(fresh), { clock });
    expect(late.result.exitCode).toBe(2);

    const forAgent = await cli({ token: matt })([
      "user",
      "login-link",
      "matt/legacy",
    ]);
    expect(forAgent.exitCode).toBe(3);
    expect(failure(forAgent)).toMatchObject({ _tag: "UserRefusedError" });

    const agentName = await cli({ token: matt })([
      "user",
      "create",
      "--display-name",
      "Helper",
      "matt/helper",
    ]);
    expect(agentName.exitCode).toBe(3);
  });
});

describe("only an Admin, as a Person, adds a Person", () => {
  it("refuses a non-Admin Person and an Agent with exit 10", async () => {
    const matt = await mattLogin();
    const created = await cli({ token: matt })([
      "user",
      "create",
      "--display-name",
      "Ada",
      "ada",
    ]);
    newMachine();
    const ada = (await logInWithLink(loginLinkIn(created))).secret;

    for (const token of [ada, undefined]) {
      const refused = await cli({ token })([
        "user",
        "create",
        "--display-name",
        "Bob",
        "bob",
      ]);
      expect(refused.exitCode).toBe(10);
      expect(failure(refused)).toMatchObject({
        _tag: "NotAllowedError",
        action: "users.manage",
      });
    }
  });
});

describe("deactivating a User", () => {
  it("refuses their Logins and their Agents' keys at once, and reactivating gives none back", async () => {
    const matt = await mattLogin();
    const created = await cli({ token: matt })([
      "user",
      "create",
      "--display-name",
      "Ada",
      "ada",
    ]);
    const adaId = json<{ name: string }>(created.stdout).name;
    newMachine();
    const ada = (await logInWithLink(loginLinkIn(created))).secret;

    const [person] = await testDb
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(sql`${schema.users.name} = ${adaId}`);
    await testDb.insert(schema.users).values({
      id: "agent_ada_bot",
      name: "ada/bot",
      displayName: "Bot",
      kind: "agent",
      ownerId: person?.id ?? "",
    });
    const key = generateApiToken();
    await testDb.insert(schema.apiTokens).values({
      id: key.id,
      tokenHash: key.tokenHash,
      name: "box",
      ownerId: "agent_ada_bot",
      expiresAt: toDate(nowMs() + 60 * 60 * 1000),
    });
    expect((await whoami(ada)).exitCode).toBe(0);
    expect(parsed((await whoami(key.secret)).stdout)).toMatchObject({
      name: "ada/bot",
      owner: "ada",
    });

    const deactivated = await cli({ token: matt })([
      "user",
      "deactivate",
      "ada",
    ]);
    expect(deactivated.exitCode).toBe(0);
    expect(parsed(deactivated.stdout)).toMatchObject({ active: false });

    expect((await whoami(ada)).exitCode).toBe(5);
    expect((await whoami(key.secret)).exitCode).toBe(5);

    const reactivated = await cli({ token: matt })([
      "user",
      "reactivate",
      "ada",
    ]);
    expect(reactivated.exitCode).toBe(0);
    expect(parsed(reactivated.stdout)).toMatchObject({ active: true });
    expect(reactivated.stdout).not.toContain("cvmlink_");
    expect((await whoami(ada)).exitCode).toBe(5);
    expect((await whoami(key.secret)).exitCode).toBe(5);
  });

  it("makes a Person an Admin and takes it away", async () => {
    const matt = await mattLogin();
    await cli({ token: matt })([
      "user",
      "create",
      "--display-name",
      "Ada",
      "ada",
    ]);
    const made = await cli({ token: matt })(["user", "admin", "ada"]);
    expect(parsed(made.stdout)).toMatchObject({ name: "ada", admin: true });
    const removed = await cli({ token: matt })([
      "user",
      "admin",
      "--remove",
      "ada",
    ]);
    expect(parsed(removed.stdout)).toMatchObject({ name: "ada", admin: false });
  });
});

describe("the console Login Link", () => {
  it("refuses off the author's machine with exit 7, before touching the database", async () => {
    vi.stubEnv(LOCAL_MACHINE_ENV_KEY, "false");
    const refused = await cli()(["admin", "login-link", "matt"]);
    expect(refused.exitCode).toBe(7);
    expect(failure(refused)).toMatchObject({
      _tag: "LocalOnlyCommandError",
      command: "cvm admin login-link",
    });
    const { rows } = await testDb.execute(
      sql`SELECT count(*)::int AS n FROM "course-video-manager_login_link"`
    );
    expect(rows[0]).toEqual({ n: 0 });
  });

  it("prints a Login Link for a named Person that logs a machine in as them", async () => {
    const issued = await consoleLoginLink("matt");
    expect(issued.name).toBe("matt");
    const { secret } = await logInWithLink(issued.loginLink);
    expect(parsed((await whoami(secret)).stdout)).toMatchObject({
      name: "matt",
      admin: true,
    });
  });
});
