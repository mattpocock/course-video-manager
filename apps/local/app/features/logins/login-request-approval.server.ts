import { Effect } from "effect";
import { CurrentLogin } from "@cvm/core/services/current-login";
import { LoginOperationsService } from "@/services/db-login-operations.server";

export const loadLoginRequest = (userCode: string) =>
  Effect.flatMap(LoginOperationsService, (logins) =>
    logins.getRequest(userCode)
  ).pipe(Effect.catchTag("NotFoundError", () => Effect.succeed(null)));

export const approveLoginRequest = (userCode: string) =>
  Effect.flatMap(LoginOperationsService, (logins) =>
    logins.approveRequest(userCode)
  ).pipe(
    Effect.provide(CurrentLogin.none),
    Effect.map((request) => ({ approved: request, error: null })),
    Effect.catchTags({
      NotFoundError: (error) =>
        Effect.succeed({ approved: null, error: error.message ?? null }),
      NotAllowedError: (error) =>
        Effect.succeed({ approved: null, error: error.message }),
    })
  );
