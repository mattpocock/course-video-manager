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
import { CurrentLogin } from "@cvm/core/services/current-login";
import { ActingUser } from "@cvm/core/services/acting-user";
import { LOGIN_EXPIRED_MESSAGE } from "@cvm/core/rpc/rpc-errors";
import { LoginOperationsService } from "@/services/db-login-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { approveLoginRequest } from "@/features/logins/login-request-approval.server";
import { nowMs } from "@/packages/clock";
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
  type RunResult,
} from "./cli-write-test-harness";
import { LoginClient } from "./rpc-layer.login";
import {
  readSavedLogin,
  savedLoginsPath,
  type SavedLogin,
} from "./saved-logins";
import { chooseToken } from "./env";

let testDb: TestDb;
let firstMachine = "";
const machines: string[] = [];

const useMachine = (home: string) => {
  vi.stubEnv("HOME", home);
};
const newMachine = () => {
  const home = nodeFs.mkdtempSync(nodePath.join(os.tmpdir(), "cvm-login-"));
  machines.push(home);
  useMachine(home);
  return home;
};

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  firstMachine = newMachine();
});

afterEach(() => {
  vi.unstubAllEnvs();
  for (const home of machines.splice(0)) {
    nodeFs.rmSync(home, { recursive: true, force: true });
  }
});

const DAY_MS = 24 * 60 * 60 * 1000;

const movableClock = () => {
  let now = nowMs();
  const clock: Clock.Clock = {
    ...Clock.make(),
    unsafeCurrentTimeMillis: () => now,
    currentTimeMillis: Effect.sync(() => now),
    unsafeCurrentTimeNanos: () => BigInt(now) * 1_000_000n,
    currentTimeNanos: Effect.sync(() => BigInt(now) * 1_000_000n),
  };
  return { clock, advance: (ms: number) => (now += ms) };
};

const waitingUserCode = async (): Promise<string> => {
  const { rows } = await testDb.execute<{ user_code: string }>(
    sql`SELECT user_code FROM "course-video-manager_login_request" ORDER BY created_at DESC LIMIT 1`
  );
  return rows[0]?.user_code ?? "";
};

const approveOnDesktop = async (userCode: string) =>
  Effect.runPromise(
    approveLoginRequest(userCode).pipe(
      Effect.provide(
        Layer.mergeAll(
          LoginOperationsService.Default.pipe(
            Layer.provide(
              Layer.succeed(DrizzleService, DrizzleService.make(testDb))
            )
          ),
          ActingUser.matt,
          CurrentLogin.none
        )
      )
    )
  );

const cli = (options: RemoteHarnessOptions = {}) =>
  makeRun(buildWriteLayer(testDb, options));

const savedHere = (): SavedLogin => {
  const saved = readSavedLogin(TEST_API_BASE_URL);
  if (saved === undefined) throw new Error("no Login saved on this machine");
  return saved;
};

const logIn = async (
  approve: (userCode: string) => Promise<unknown> = approveOnDesktop,
  options: RemoteHarnessOptions = {}
) => {
  let approved = false;
  const run = cli({
    ...options,
    beforeRequest: async (url) => {
      if (!approved && url.endsWith("/login-request/collect")) {
        approved = true;
        await approve(await waitingUserCode());
      }
    },
  });
  const result = await run(["login"]);
  return { result, saved: savedHere() };
};

const whoami = async (token: string, options: RemoteHarnessOptions = {}) =>
  cli({ ...options, token })(["whoami"]);

const parsed = (text: string): unknown => JSON.parse(text);

const failure = (r: RunResult): unknown =>
  parsed(r.stderr.trim().split("\n").at(-1) ?? "");

const ndjson = (text: string): unknown[] => text.trim().split("\n").map(parsed);

describe("cvm login", () => {
  it("starts a Login Request, is approved on the desktop, collects its Login, and whoami prints the approving Person", async () => {
    const { result, saved } = await logIn();

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toMatch(/[A-Z]{4}-[A-Z]{4}/);
    expect(result.stderr).toContain("/login-requests/");
    expect(parsed(result.stdout)).toMatchObject({
      user: "matt",
      login: saved.loginId,
    });

    const file = savedLoginsPath() ?? "";
    expect(file.startsWith(firstMachine)).toBe(true);
    expect(nodeFs.statSync(file).mode & 0o777).toBe(0o600);

    const me = await whoami(saved.secret);
    expect(me.exitCode).toBe(0);
    expect(parsed(me.stdout)).toMatchObject({
      name: "matt",
      kind: "person",
      owner: null,
    });
  });

  it("is approved from a logged-in CLI with `cvm login approve <code>`", async () => {
    const first = await logIn();

    newMachine();
    const second = await logIn((code) =>
      cli({ token: first.saved.secret })(["login", "approve", code])
    );

    expect(second.result.exitCode).toBe(0);
    expect(second.saved.loginId).not.toBe(first.saved.loginId);
    expect(parsed((await whoami(second.saved.secret)).stdout)).toMatchObject({
      name: "matt",
    });
  });

  it("refuses an Agent's approval, exit 10", async () => {
    await Effect.runPromise(
      Effect.flatMap(LoginClient, (c) => c.start({ host: "box" })).pipe(
        Effect.provide(buildWriteLayer(testDb))
      )
    );

    const refused = await cli()(["login", "approve", await waitingUserCode()]);

    expect(refused.exitCode).toBe(10);
    expect(failure(refused)).toMatchObject({
      _tag: "NotAllowedError",
      action: "login.approve",
    });
  });

  it("fails a second collect, an expired request, and the user code used as a request id", async () => {
    const time = movableClock();
    const layer = buildWriteLayer(testDb, { clock: time.clock });
    const client = <A, E>(f: (c: LoginClient["Type"]) => Effect.Effect<A, E>) =>
      Effect.runPromise(
        Effect.flatMap(LoginClient, f).pipe(Effect.provide(layer))
      );
    const notFound = { _tag: "NotFoundError" };

    const started = await client((c) => c.start({ host: "box" }));
    expect(
      await client((c) => Effect.flip(c.collect(started.userCode)))
    ).toMatchObject(notFound);
    await approveOnDesktop(started.userCode);
    expect(await client((c) => c.collect(started.requestId))).toMatchObject({
      status: "collected",
    });
    expect(
      await client((c) => Effect.flip(c.collect(started.requestId)))
    ).toMatchObject(notFound);

    const late = await client((c) => c.start({ host: "box" }));
    expect(await client((c) => c.collect(late.requestId))).toEqual({
      status: "pending",
    });
    time.advance(10 * 60 * 1000);
    expect(
      await client((c) => Effect.flip(c.collect(late.requestId)))
    ).toMatchObject(notFound);
  });

  it("renews a Login used on day 89; one idle for 90 days is refused once with the expiry message, then like any bad token", async () => {
    const time = movableClock();
    const { saved } = await logIn(approveOnDesktop, { clock: time.clock });
    const asLogin = () => whoami(saved.secret, { clock: time.clock });
    const anUnknownToken = await whoami("cvmlogin_0000000000000000_nope");

    time.advance(89 * DAY_MS);
    expect((await asLogin()).exitCode).toBe(0);
    time.advance(89 * DAY_MS);
    expect((await asLogin()).exitCode).toBe(0);

    time.advance(90 * DAY_MS);
    const expired = await asLogin();
    expect(expired.exitCode).toBe(5);
    expect(failure(expired)).toEqual({
      _tag: "AuthenticationError",
      message: LOGIN_EXPIRED_MESSAGE,
    });

    const after = await asLogin();
    expect(after.exitCode).toBe(5);
    expect(after.stderr).toBe(anUnknownToken.stderr);
    expect(after.stdout).toBe("");
  });

  it("logout ends only this machine's Login, and forgets it here", async () => {
    const a = await logIn();
    newMachine();
    const b = await logIn();

    useMachine(firstMachine);
    const out = await cli()(["logout"]);
    expect(out.exitCode).toBe(0);
    expect(parsed(out.stdout)).toEqual({ loggedOut: a.saved.loginId });
    expect(readSavedLogin(TEST_API_BASE_URL)).toBeUndefined();

    expect((await whoami(a.saved.secret)).exitCode).toBe(5);
    expect((await whoami(b.saved.secret)).exitCode).toBe(0);

    const again = await cli()(["logout"]);
    expect(again.exitCode).toBe(2);
  });

  it("lists your live Logins and revokes one", async () => {
    const a = await logIn();
    newMachine();
    const b = await logIn();

    const listed = await cli({ token: a.saved.secret })(["login", "list"]);
    const rows = ndjson(listed.stdout);
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: a.saved.loginId, current: true }),
        expect.objectContaining({ id: b.saved.loginId, current: false }),
      ])
    );

    const revoked = await cli({ token: a.saved.secret })([
      "login",
      "revoke",
      b.saved.loginId,
    ]);
    expect(revoked.exitCode).toBe(0);
    expect((await whoami(b.saved.secret)).exitCode).toBe(5);
    expect((await whoami(a.saved.secret)).exitCode).toBe(0);
  });
});

describe("which credential cvm presents", () => {
  it("CVM_API_TOKEN, when set, wins over a saved Login", () => {
    expect(chooseToken({ envToken: "agent-key", savedLogin: "login" })).toBe(
      "agent-key"
    );
    expect(chooseToken({ envToken: undefined, savedLogin: "login" })).toBe(
      "login"
    );
    expect(
      chooseToken({ envToken: undefined, savedLogin: undefined })
    ).toBeUndefined();
  });
});
