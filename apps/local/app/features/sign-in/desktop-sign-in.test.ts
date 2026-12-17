import { it } from "@effect/vitest";
import { sql } from "drizzle-orm";
import { Effect, Layer, ManagedRuntime, Runtime, TestClock } from "effect";
import { RouterContextProvider } from "react-router";
import { beforeAll, beforeEach, describe, expect, vi } from "vitest";
import {
  LEGACY_AGENT_USER_ID,
  MATT_USER_ID,
} from "@cvm/core/features/users/backfilled-users";
import { ActingUser } from "@cvm/core/services/acting-user";
import { CurrentLogin } from "@cvm/core/services/current-login";
import { toDate } from "@/packages/clock";
import { CourseWriteService } from "@/services/course-write-service";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { LoginOperationsService } from "@/services/db-login-operations.server";
import type { UnknownDBServiceError } from "@/services/db-service-errors";
import { UserOperationsService } from "@/services/db-user-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { makeAction, makeLoader } from "@/services/route-action.server";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import {
  buildWriteLayer,
  makeRun,
  ndjson,
  seedWrite,
  type RunResult,
} from "@/cli/cli-write-test-harness";
import { LOGIN_COOKIE, makeSignInGate } from "./desktop-login.server";
import {
  collectOnDevice,
  signInPage,
  signInWithLink,
  signOut,
  startOnDevice,
} from "./sign-in.server";

vi.hoisted(() => {
  vi.stubEnv("STORAGE_ROOTS", "/test-storage-root");
});

type Services =
  | LoginOperationsService
  | UserOperationsService
  | CourseWriteService
  | LessonSectionOperationsService
  | DrizzleService;

let testDb: TestDb;
let services: Layer.Layer<Services>;
let routeRuntime: ManagedRuntime.ManagedRuntime<Services, never>;
let cvm: (argv: ReadonlyArray<string>) => Promise<RunResult>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  services = Layer.mergeAll(
    LoginOperationsService.Default,
    UserOperationsService.Default,
    CourseWriteService.Default
  ).pipe(
    Layer.provideMerge(LessonSectionOperationsService.Default),
    Layer.provideMerge(
      Layer.succeed(DrizzleService, DrizzleService.make(testDb))
    )
  );
  routeRuntime = ManagedRuntime.make(services);
  cvm = makeRun(buildWriteLayer(testDb));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  await testDb.execute(
    sql`DELETE FROM "course-video-manager_user" WHERE id NOT IN (${MATT_USER_ID}, ${LEGACY_AGENT_USER_ID})`
  );
});

const APP = "http://localhost:5173";
const CHROME_ON_WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const DAY_MS = 24 * 60 * 60 * 1000;
const START = toDate("2026-12-16T09:00:00Z").getTime();

const browser = (
  path: string,
  options: { cookie?: string; page?: boolean; method?: string } = {}
) =>
  new Request(`${APP}${path}`, {
    method: options.method ?? "GET",
    headers: {
      Accept: options.page === false ? "*/*" : "text/html",
      "User-Agent": CHROME_ON_WINDOWS,
      ...(options.cookie === undefined
        ? {}
        : { Cookie: `${LOGIN_COOKIE}=${options.cookie}` }),
    },
  });

const loginCookieOf = (response: Response): string | undefined =>
  response.headers
    .getSetCookie()
    .find((c) => c.startsWith(`${LOGIN_COOKIE}=`))
    ?.split(";")[0]
    ?.slice(LOGIN_COOKIE.length + 1);

type RouteHandler = (args: {
  request: Request;
  params: Record<string, string | undefined>;
  context: RouterContextProvider;
}) => Promise<unknown>;

type Outcome =
  | { readonly kind: "answered"; readonly response: Response }
  | { readonly kind: "threw"; readonly thrown: unknown };

const throughGate = (
  resolveWith: Runtime.Runtime<LoginOperationsService>,
  request: Request,
  handle: RouteHandler
) =>
  Effect.promise(async (): Promise<Outcome> => {
    const gate = makeSignInGate((secret) =>
      Runtime.runPromise(resolveWith)(
        Effect.flatMap(LoginOperationsService, (logins) =>
          logins.resolveLogin(secret)
        )
      )
    );
    const context = new RouterContextProvider();
    const url = new URL(request.url);
    try {
      const response = await gate(
        { request, params: {}, context, url, pattern: url.pathname },
        async () => {
          const answer = await handle({ request, params: {}, context });
          return answer instanceof Response ? answer : Response.json(answer);
        }
      );
      if (!(response instanceof Response)) throw new Error("no response");
      return { kind: "answered", response };
    } catch (thrown) {
      return { kind: "threw", thrown };
    }
  });

const answered = (outcome: Outcome): Response => {
  if (outcome.kind !== "answered") throw new Error("the route did not answer");
  return outcome.response;
};

const redirected = (outcome: Outcome): Response => {
  if (outcome.kind !== "answered") throw new Error("the gate did not answer");
  expect(outcome.response.status).toBe(302);
  return outcome.response;
};

const isThrownData = (
  thrown: unknown
): thrown is { data: unknown; init: ResponseInit | null } =>
  typeof thrown === "object" &&
  thrown !== null &&
  "data" in thrown &&
  "init" in thrown;

const refused = (outcome: Outcome) => {
  if (outcome.kind !== "threw" || !isThrownData(outcome.thrown)) {
    throw new Error("the gate did not refuse");
  }
  return { message: outcome.thrown.data, status: outcome.thrown.init?.status };
};

const bodyOf = (response: Response) =>
  Effect.promise((): Promise<unknown> => response.json());

const whoAmIPage: RouteHandler = (args) =>
  makeLoader(
    { effect: () => Effect.map(ActingUser, (user) => ({ name: user.name })) },
    routeRuntime
  )(args);

const unreached: RouteHandler = () =>
  Promise.reject(new Error("the route ran with nobody signed in"));

const asMatt = Layer.merge(
  ActingUser.matt,
  Layer.succeed(CurrentLogin, { loginId: null })
);

const makeAda = Effect.gen(function* () {
  const users = yield* UserOperationsService;
  const created = yield* users.createPerson({
    name: "ada",
    displayName: "Ada",
  });
  yield* users.setAdmin("ada", true);
  return created.loginLink.secret;
}).pipe(Effect.provide(asMatt));

const signInAsAda = Effect.gen(function* () {
  const link = yield* makeAda;
  const answer = yield* signInWithLink(
    browser(`/login-links/${link}`, { method: "POST" }),
    `${APP}/login-links/${link}`,
    "/"
  );
  if (!(answer instanceof Response)) throw new Error("not signed in");
  const cookie = loginCookieOf(answer);
  if (cookie === undefined) throw new Error("no Login cookie set");
  return { answer, cookie };
});

describe("the desktop sign-in gate", () => {
  it.effect(
    "with no cookie, redirects a page to sign-in and refuses an API route, but lets sign-in through",
    () =>
      Effect.gen(function* () {
        const rt = yield* Effect.runtime<LoginOperationsService>();

        const page = redirected(
          yield* throughGate(rt, browser("/courses/abc?tab=x"), unreached)
        );
        expect(page.headers.get("Location")).toBe(
          "/sign-in?redirectTo=%2Fcourses%2Fabc%3Ftab%3Dx"
        );

        redirected(
          yield* throughGate(
            rt,
            browser("/courses/abc.data", { page: false }),
            unreached
          )
        );

        expect(
          refused(
            yield* throughGate(
              rt,
              browser("/api/jobs", { page: false, cookie: "cvmlogin_forged" }),
              unreached
            )
          )
        ).toEqual({
          message: "Sign in to the Course Video Manager first.",
          status: 401,
        });

        const signIn = answered(
          yield* throughGate(
            rt,
            browser("/sign-in"),
            makeLoader(
              { effect: () => Effect.succeed("sign in") },
              routeRuntime
            )
          )
        );
        expect(signIn.status).toBe(200);
      }).pipe(Effect.provide(services))
  );

  it.effect(
    "with a valid cookie, runs the route as the signed-in Person and renews the Login",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(START);
        const rt = yield* Effect.runtime<LoginOperationsService>();
        const { answer, cookie } = yield* signInAsAda;
        expect(answer.status).toBe(302);
        expect(answer.headers.get("Location")).toBe("/");
        expect(
          answer.headers
            .getSetCookie()
            .find((c) => c.startsWith(`${LOGIN_COOKIE}=`))
        ).toMatch(/; Path=\/; HttpOnly; SameSite=Lax; Max-Age=7776000$/);

        for (const day of [89, 89]) {
          yield* TestClock.adjust(day * DAY_MS);
          const home = answered(
            yield* throughGate(rt, browser("/", { cookie }), whoAmIPage)
          );
          expect(yield* bodyOf(home)).toEqual({ name: "ada" });
          expect(loginCookieOf(home)).toBe(cookie);
        }
      }).pipe(Effect.provide(services))
  );

  it.effect(
    'with a cookie unused for 90 days, sends the page to sign-in with the "ended after 90 days unused" line',
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(START);
        const rt = yield* Effect.runtime<LoginOperationsService>();
        const { cookie } = yield* signInAsAda;

        yield* TestClock.adjust(90 * DAY_MS);
        const page = redirected(
          yield* throughGate(rt, browser("/courses", { cookie }), whoAmIPage)
        );
        const location = page.headers.get("Location") ?? "";
        expect(location).toBe("/sign-in?redirectTo=%2Fcourses&ended=1");
        expect(page.headers.getSetCookie()).toEqual([
          expect.stringMatching(new RegExp(`^${LOGIN_COOKIE}=; .*Max-Age=0`)),
        ]);
        expect(signInPage(browser(location)).notice).toBe(
          "Your login on this device ended after 90 days unused. Sign in again."
        );

        const again = redirected(
          yield* throughGate(rt, browser("/courses", { cookie }), whoAmIPage)
        );
        expect(again.headers.get("Location")).toBe(
          "/sign-in?redirectTo=%2Fcourses"
        );
      }).pipe(Effect.provide(services))
  );
});

describe("signing a device in", () => {
  it.effect(
    "approved from a logged-in CLI, signs the device in as the approving Person",
    () =>
      Effect.gen(function* () {
        const rt = yield* Effect.runtime<LoginOperationsService>();
        const logins = yield* LoginOperationsService;

        const started = yield* startOnDevice(
          browser("/sign-in", { method: "POST" })
        );
        const userCode = started.data.userCode ?? "";
        expect(userCode).toMatch(/^[A-Z]{4}-[A-Z]{4}$/);
        const requestCookie =
          new Headers(started.init?.headers).getSetCookie()[0]?.split(";")[0] ??
          "";
        const polling = new Request(`${APP}/sign-in`, {
          method: "POST",
          headers: { Cookie: requestCookie },
        });

        const pending = yield* collectOnDevice(polling, "/courses");
        expect(pending).not.toBeInstanceOf(Response);

        yield* logins.approveRequest(userCode).pipe(Effect.provide(asMatt));

        const done = yield* collectOnDevice(polling, "/courses");
        if (!(done instanceof Response)) throw new Error("not signed in");
        expect(done.headers.get("Location")).toBe("/courses");

        const home = answered(
          yield* throughGate(
            rt,
            browser("/", { cookie: loginCookieOf(done) }),
            whoAmIPage
          )
        );
        expect(yield* bodyOf(home)).toEqual({ name: "matt" });
      }).pipe(Effect.provide(services))
  );

  it.effect("a spent Login Link signs nothing in", () =>
    Effect.gen(function* () {
      const link = yield* makeAda;
      const first = yield* signInWithLink(browser("/"), link, "/");
      expect(first).toBeInstanceOf(Response);
      const second = yield* signInWithLink(browser("/"), link, "/");
      if (second instanceof Response) throw new Error("signed in twice");
      expect(second.data.error).toMatch(/used already, expired/);
    }).pipe(Effect.provide(services))
  );

  it.effect("signing out ends this device's Login", () =>
    Effect.gen(function* () {
      const rt = yield* Effect.runtime<LoginOperationsService>();
      const { cookie } = yield* signInAsAda;
      const signOutAction = makeAction<
        Response,
        UnknownDBServiceError,
        LoginOperationsService | ActingUser | CurrentLogin
      >(
        { input: "none", effect: ({ request }) => signOut(request) },
        routeRuntime
      );

      const out = answered(
        yield* throughGate(
          rt,
          browser("/sign-out", { cookie, method: "POST" }),
          signOutAction
        )
      );
      expect(out.headers.get("Location")).toBe("/sign-in");
      expect(out.headers.getSetCookie()).toEqual([
        expect.stringMatching(new RegExp(`^${LOGIN_COOKIE}=; .*Max-Age=0`)),
      ]);

      const after = redirected(
        yield* throughGate(rt, browser("/", { cookie }), whoAmIPage)
      );
      expect(after.headers.get("Location")).toBe("/sign-in");
    }).pipe(Effect.provide(services))
  );
});

describe("edits made on the desktop", () => {
  it.effect("appear in `cvm edit-log` as the signed-in Person", () =>
    Effect.gen(function* () {
      const rt = yield* Effect.runtime<LoginOperationsService>();
      const seed = yield* Effect.promise(() => seedWrite(testDb));
      const { cookie } = yield* signInAsAda;

      const addLesson: RouteHandler = (args) =>
        makeAction(
          {
            input: "none",
            effect: () =>
              Effect.flatMap(CourseWriteService, (writes) =>
                writes.createLesson(seed.draftSectionId, "From the desktop")
              ),
          },
          routeRuntime
        )(args);
      answered(
        yield* throughGate(
          rt,
          browser("/api/lessons", { cookie, method: "POST", page: false }),
          addLesson
        )
      );

      const log = yield* Effect.promise(() =>
        cvm(["edit-log", "--course", seed.courseId])
      );
      expect(log.exitCode).toBe(0);
      expect(ndjson(log.stdout)).toEqual([
        expect.objectContaining({
          user: "ada",
          kind: "lesson",
          action: "create",
        }),
      ]);
    }).pipe(Effect.provide(services))
  );
});
