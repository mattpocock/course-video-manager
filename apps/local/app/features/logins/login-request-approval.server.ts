import { Effect } from "effect";
import { LoginOperationsService } from "@/services/db-login-operations.server";

export const loadLoginRequest = (userCode: string) =>
  Effect.flatMap(LoginOperationsService, (logins) =>
    logins.getRequest(userCode)
  ).pipe(Effect.catchTag("NotFoundError", () => Effect.succeed(null)));

export const approveLoginRequest = (userCode: string) =>
  Effect.flatMap(LoginOperationsService, (logins) =>
    logins.approveRequest(userCode)
  ).pipe(
    Effect.map((request) => ({ approved: request, error: null })),
    Effect.catchTags({
      NotFoundError: (error) =>
        Effect.succeed({ approved: null, error: error.message ?? null }),
      NotAllowedError: (error) =>
        Effect.succeed({ approved: null, error: error.message }),
    })
  );
