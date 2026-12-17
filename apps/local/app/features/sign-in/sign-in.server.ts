import { Effect } from "effect";
import { data, redirect } from "react-router";
import { CurrentLogin } from "@cvm/core/services/current-login";
import { loginLinkSecretFrom } from "@cvm/core/lib/login-secret.server";
import { LoginOperationsService } from "@/services/db-login-operations.server";
import {
  clearedCookie,
  LOGIN_COOKIE,
  LOGIN_ENDED_NOTICE,
  LOGIN_REQUEST_COOKIE,
  loginCookie,
  readCookie,
  safeRedirectTo,
  SIGN_IN_PATH,
  whereFrom,
} from "./desktop-login.server";
import type { SignInPageData, SignInState } from "./sign-in-form";

const LOGIN_REQUEST_SECONDS = 10 * 60;

const waitingRequest = (
  request: Request
): { userCode: string; requestId: string } | null => {
  const raw = readCookie(request, LOGIN_REQUEST_COOKIE);
  if (raw === undefined) return null;
  const separator = raw.indexOf(".");
  if (separator === -1) return null;
  return {
    userCode: raw.slice(0, separator),
    requestId: raw.slice(separator + 1),
  };
};

export const signInPage = (request: Request): SignInPageData => {
  const url = new URL(request.url);
  return {
    notice: url.searchParams.has("ended") ? LOGIN_ENDED_NOTICE : null,
    userCode: waitingRequest(request)?.userCode ?? null,
    redirectTo: safeRedirectTo(url.searchParams.get("redirectTo")),
  };
};

const signedIn = (request: Request, secret: string, redirectTo: string) => {
  const headers = new Headers();
  headers.append("Set-Cookie", loginCookie(request, secret));
  headers.append("Set-Cookie", clearedCookie(request, LOGIN_REQUEST_COOKIE));
  return redirect(safeRedirectTo(redirectTo), { headers });
};

export const signInWithLink = (
  request: Request,
  pasted: string,
  redirectTo: string
) =>
  Effect.flatMap(LoginOperationsService, (logins) =>
    logins.redeemLinkOnDesktop(loginLinkSecretFrom(pasted), {
      where: whereFrom(request),
    })
  ).pipe(
    Effect.map((collected) =>
      signedIn(request, collected.login.secret, redirectTo)
    ),
    Effect.catchTag("NotFoundError", (error) =>
      Effect.succeed(
        data<SignInState>({
          userCode: null,
          error: error.message ?? "That Login Link is no good.",
        })
      )
    )
  );

export const startOnDevice = (request: Request) =>
  Effect.flatMap(LoginOperationsService, (logins) =>
    logins.startRequest({ host: whereFrom(request) })
  ).pipe(
    Effect.map((started) => {
      const headers = new Headers();
      headers.append(
        "Set-Cookie",
        [
          `${LOGIN_REQUEST_COOKIE}=${started.userCode}.${started.requestId}`,
          "Path=/",
          "HttpOnly",
          "SameSite=Lax",
          `Max-Age=${LOGIN_REQUEST_SECONDS}`,
          ...(new URL(request.url).protocol === "https:" ? ["Secure"] : []),
        ].join("; ")
      );
      return data<SignInState>(
        { userCode: started.userCode, error: null },
        { headers }
      );
    }),
    Effect.catchTag("LoginRequestLimitError", (error) =>
      Effect.succeed(
        data<SignInState>({ userCode: null, error: error.message })
      )
    )
  );

export const collectOnDevice = (request: Request, redirectTo: string) =>
  Effect.gen(function* () {
    const waiting = waitingRequest(request);
    if (waiting === null) {
      return data<SignInState>({ userCode: null, error: null });
    }
    const logins = yield* LoginOperationsService;
    const collected = yield* logins
      .collectRequestOnDesktop(waiting.requestId)
      .pipe(Effect.catchTag("NotFoundError", () => Effect.succeed(null)));
    if (collected === null) {
      return data<SignInState>(
        {
          userCode: null,
          error:
            "That code expired (they last 10 minutes) or was used already. Start again.",
        },
        {
          headers: {
            "Set-Cookie": clearedCookie(request, LOGIN_REQUEST_COOKIE),
          },
        }
      );
    }
    if (collected.status === "pending") {
      return data<SignInState>({ userCode: waiting.userCode, error: null });
    }
    return signedIn(request, collected.login.secret, redirectTo);
  });

export const signOut = (request: Request) =>
  Effect.flatMap(LoginOperationsService, (logins) => logins.logout()).pipe(
    Effect.catchTag("NotFoundError", () => Effect.void),
    Effect.as(
      redirect(SIGN_IN_PATH, {
        headers: { "Set-Cookie": clearedCookie(request, LOGIN_COOKIE) },
      })
    )
  );

export const listMyLogins = Effect.flatMap(LoginOperationsService, (logins) =>
  logins.listLogins()
);

export const revokeMyLogin = (request: Request, id: string) =>
  Effect.gen(function* () {
    const logins = yield* LoginOperationsService;
    const { loginId } = yield* CurrentLogin;
    yield* logins.revokeLogin(id);
    if (id === loginId) {
      return redirect(SIGN_IN_PATH, {
        headers: { "Set-Cookie": clearedCookie(request, LOGIN_COOKIE) },
      });
    }
    return { revoked: id };
  });
