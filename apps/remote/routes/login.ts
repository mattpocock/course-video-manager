import { LoginOperationsService } from "@cvm/core/services/db-login-operations.server";
import { Hono } from "hono";
import { forward, forwardPublic } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

export const loginRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/approveRequest",
      forward(runtime, LoginOperationsService, "approveRequest")
    )
    .post("/listLogins", forward(runtime, LoginOperationsService, "listLogins"))
    .post(
      "/revokeLogin",
      forward(runtime, LoginOperationsService, "revokeLogin")
    )
    .post("/logout", forward(runtime, LoginOperationsService, "logout"));

export const loginRequestRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/start",
      forwardPublic(runtime, LoginOperationsService, "startRequest")
    )
    .post(
      "/collect",
      forwardPublic(runtime, LoginOperationsService, "collectRequest")
    );

export const loginLinkRoutes = (runtime: RemoteRuntime) =>
  new Hono().post(
    "/redeem",
    forwardPublic(runtime, LoginOperationsService, "redeemLink")
  );
