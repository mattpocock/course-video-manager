import { Effect, Layer } from "effect";
import {
  createContext,
  data,
  redirect,
  type MiddlewareFunction,
  type RouterContextProvider,
} from "react-router";
import { ActingUser, type User } from "@cvm/core/services/acting-user";
import { CurrentLogin } from "@cvm/core/services/current-login";
import {
  LOGIN_IDLE_MS,
  type LoginResolution,
} from "@/services/db-login-operations.server";

export const LOGIN_COOKIE = "cvm_login";

export const LOGIN_REQUEST_COOKIE = "cvm_login_request";

export const SIGN_IN_PATH = "/sign-in";

export const LOGIN_ENDED_NOTICE =
  "Your login on this device ended after 90 days unused. Sign in again.";

const SIGN_IN_REFUSAL = "Sign in to the Course Video Manager first.";

export interface SignedIn {
  readonly user: User;
  readonly loginId: string;
}

export const signedInContext = createContext<SignedIn | null>(null);

const SIGN_IN_EXEMPT: readonly RegExp[] = [
  /^\/sign-in$/,
  /^\/login-links\/[^/]+$/,
  /^\/diagram-render$/,
];

const pagePath = (pathname: string): string =>
  pathname.endsWith(".data") ? pathname.slice(0, -5) : pathname;

export const signInExempt = (pathname: string): boolean =>
  SIGN_IN_EXEMPT.some((pattern) => pattern.test(pagePath(pathname)));

const isPageRequest = (request: Request): boolean =>
  new URL(request.url).pathname.endsWith(".data") ||
  (request.headers.get("Accept") ?? "").includes("text/html");

export const readCookie = (
  request: Request,
  name: string
): string | undefined => {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    const value = part.slice(separator + 1).trim();
    return value === "" ? undefined : value;
  }
  return undefined;
};

const cookie = (
  request: Request,
  name: string,
  value: string,
  maxAgeSeconds: number
): string =>
  [
    `${name}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
    ...(new URL(request.url).protocol === "https:" ? ["Secure"] : []),
  ].join("; ");

export const loginCookie = (request: Request, secret: string): string =>
  cookie(request, LOGIN_COOKIE, secret, Math.floor(LOGIN_IDLE_MS / 1000));

export const clearedCookie = (request: Request, name: string): string =>
  cookie(request, name, "", 0);

export const safeRedirectTo = (raw: string | null | undefined): string =>
  raw !== null &&
  raw !== undefined &&
  raw.startsWith("/") &&
  !raw.startsWith("//") &&
  !raw.startsWith("/\\")
    ? raw
    : "/";

const signInUrl = (request: Request, ended: boolean): string => {
  const url = new URL(request.url);
  const params = new URLSearchParams();
  const back = pagePath(url.pathname) + url.search;
  if (back !== "/") params.set("redirectTo", back);
  if (ended) params.set("ended", "1");
  const query = params.toString();
  return query === "" ? SIGN_IN_PATH : `${SIGN_IN_PATH}?${query}`;
};

const refuse = (
  request: Request,
  status: "expired" | "unknown",
  hadCookie: boolean
): Response => {
  const headers = new Headers();
  if (hadCookie)
    headers.append("Set-Cookie", clearedCookie(request, LOGIN_COOKIE));
  if (isPageRequest(request)) {
    return redirect(signInUrl(request, status === "expired"), { headers });
  }
  throw data(
    status === "expired"
      ? "This login ended after 90 days unused. Sign in again."
      : SIGN_IN_REFUSAL,
    { status: 401, headers }
  );
};

export const makeSignInGate =
  (
    resolve: (secret: string) => Promise<LoginResolution>
  ): MiddlewareFunction<Response> =>
  async ({ request, context }, next) => {
    if (signInExempt(new URL(request.url).pathname)) return next();

    const secret = readCookie(request, LOGIN_COOKIE);
    const resolution: LoginResolution =
      secret === undefined ? { status: "unknown" } : await resolve(secret);
    if (resolution.status !== "active" || secret === undefined) {
      return refuse(
        request,
        resolution.status === "expired" ? "expired" : "unknown",
        secret !== undefined
      );
    }

    context.set(signedInContext, {
      user: resolution.user,
      loginId: resolution.loginId,
    });
    return renewed(await next(), loginCookie(request, secret));
  };

const setsLoginCookie = (response: Response): boolean =>
  response.headers.getSetCookie().some((c) => c.startsWith(`${LOGIN_COOKIE}=`));

const renewed = (response: Response, cookie: string): Response => {
  if (setsLoginCookie(response)) return response;
  try {
    response.headers.append("Set-Cookie", cookie);
    return response;
  } catch {
    return response;
  }
};

const nobodySignedIn = (what: string): never => {
  throw new Error(
    `No one is signed in on this request, so it has no ${what}: a route the sign-in gate lets through (sign-in itself) asked for one.`
  );
};

const NOBODY: Layer.Layer<ActingUser | CurrentLogin> = Layer.merge(
  Layer.succeed(ActingUser, {
    get id() {
      return nobodySignedIn("Acting User");
    },
    get name() {
      return nobodySignedIn("Acting User");
    },
    get displayName() {
      return nobodySignedIn("Acting User");
    },
    get kind() {
      return nobodySignedIn("Acting User");
    },
    get owner() {
      return nobodySignedIn("Acting User");
    },
    get isAdmin() {
      return nobodySignedIn("Acting User");
    },
  }),
  Layer.succeed(CurrentLogin, {
    get loginId() {
      return nobodySignedIn("Login");
    },
  })
);

export const signedInLayer = (
  signedIn: SignedIn | null
): Layer.Layer<ActingUser | CurrentLogin> =>
  signedIn === null
    ? NOBODY
    : Layer.merge(
        Layer.succeed(ActingUser, signedIn.user),
        Layer.succeed(CurrentLogin, { loginId: signedIn.loginId })
      );

export const signedInOn = (
  context: Readonly<RouterContextProvider> | undefined
): SignedIn | null => context?.get(signedInContext) ?? null;

export const asSignedIn = <A, E, R>(
  context: Readonly<RouterContextProvider> | undefined,
  effect: Effect.Effect<A, E, R>
): Effect.Effect<A, E, Exclude<R, ActingUser | CurrentLogin>> =>
  Effect.provide(effect, signedInLayer(signedInOn(context)));

export const whereFrom = (request: Request): string => {
  const agent = request.headers.get("User-Agent") ?? "";
  const browser = /Edg\//.test(agent)
    ? "Edge"
    : /Firefox\//.test(agent)
      ? "Firefox"
      : /Chrome\//.test(agent)
        ? "Chrome"
        : /Safari\//.test(agent)
          ? "Safari"
          : "A browser";
  const os = /Windows/.test(agent)
    ? "Windows"
    : /Mac OS X|Macintosh/.test(agent)
      ? "macOS"
      : /Android/.test(agent)
        ? "Android"
        : /iPhone|iPad/.test(agent)
          ? "iOS"
          : /Linux/.test(agent)
            ? "Linux"
            : null;
  return os === null ? browser : `${browser} on ${os}`;
};
