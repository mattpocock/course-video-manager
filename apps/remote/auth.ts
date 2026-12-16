import type { User } from "@cvm/core/services/acting-user";
import { UserOperationsService } from "@cvm/core/services/db-user-operations.server";
import {
  LoginOperationsService,
  type LoginResolution,
} from "@cvm/core/services/db-login-operations.server";
import { isLoginSecret } from "@cvm/core/lib/login-secret.server";
import {
  AUTHENTICATION_FAILED_MESSAGE,
  AuthenticationError,
  LOGIN_EXPIRED_MESSAGE,
} from "@cvm/core/rpc/rpc-errors";
import { encodeRpcError } from "@cvm/core/rpc/wire";
import { Effect, Exit } from "effect";
import type { Context as HonoContext, MiddlewareHandler } from "hono";
import type { RemoteRuntime } from "./runtime.js";

/**
 * Bearer authentication for every RPC route.
 *
 * ONE answer for every way a token can be no good — missing header, wrong
 * scheme, malformed token, unknown id, forged secret, expired, revoked. The
 * status, the headers and the body are byte-identical in all of them, so the
 * endpoint cannot be used to work out which tokens exist. The deployed app is
 * the only place that knows the difference, and it keeps it.
 *
 * A DATABASE failure is the one thing that is NOT folded in. It says nothing
 * about any token, and an agent told "your credentials are bad" when the
 * database is down goes and fetches a new token for no reason. That answers
 * 500, which the CLI reads as a transport failure — retry later, same token.
 *
 * A token that checks out answers its User, the request's Acting User, which
 * `actingUserOf` hands to every route behind this middleware. A token whose
 * User is deactivated gets the same one answer as a bad token.
 *
 * Two kinds of credential are accepted: an Agent Key (`cvm_…`) and a Login
 * (`cvmlogin_…`). Resolving a Login renews it. One Login answer is told
 * apart, as cookout's `login_expired` is: a Login unused for 90 days is
 * refused with LOGIN_EXPIRED_MESSAGE, once. It is ended by that request, so
 * every later one with it gets the one answer like any other bad token.
 */
export const authenticate =
  (runtime: RemoteRuntime): MiddlewareHandler =>
  async (c, next) => {
    const header = c.req.header("authorization") ?? "";
    const [scheme, ...rest] = header.split(" ");
    const presented = rest.join(" ").trim();

    const rejected = (message = AUTHENTICATION_FAILED_MESSAGE) =>
      c.json(
        {
          ok: false as const,
          error: encodeRpcError(new AuthenticationError({ message })),
        },
        401,
        { "WWW-Authenticate": "Bearer" }
      );

    if (scheme?.toLowerCase() !== "bearer" || presented.length === 0) {
      return rejected();
    }

    const exit = await runtime.runPromiseExit(resolveCredential(presented));

    if (Exit.isFailure(exit)) {
      return c.json(
        { ok: false as const, error: encodeRpcError(undefined) },
        500
      );
    }
    if (exit.value.status === "expired") return rejected(LOGIN_EXPIRED_MESSAGE);
    if (exit.value.status === "unknown") return rejected();

    credentials.set(c.req.raw, {
      user: exit.value.user,
      loginId: exit.value.loginId,
    });
    return next();
  };

const resolveCredential = (presented: string) =>
  isLoginSecret(presented)
    ? Effect.flatMap(LoginOperationsService, (logins) =>
        logins.resolveLogin(presented)
      )
    : Effect.flatMap(UserOperationsService, (users) =>
        users.resolveApiToken(presented)
      ).pipe(
        Effect.map((user): LoginResolution | AgentKeyResolution =>
          user === null
            ? { status: "unknown" }
            : { status: "active", user, loginId: null }
        )
      );

type AgentKeyResolution = {
  readonly status: "active";
  readonly user: User;
  readonly loginId: null;
};

interface Credential {
  readonly user: User;
  readonly loginId: string | null;
}

const credentials = new WeakMap<Request, Credential>();

const credentialOf = (c: HonoContext): Credential => {
  const credential = credentials.get(c.req.raw);
  if (credential === undefined) {
    throw new Error(
      `No Acting User for ${c.req.path}: is the route behind authenticate()?`
    );
  }
  return credential;
};

export const actingUserOf = (c: HonoContext): User => credentialOf(c).user;

export const currentLoginOf = (c: HonoContext): string | null =>
  credentialOf(c).loginId;
