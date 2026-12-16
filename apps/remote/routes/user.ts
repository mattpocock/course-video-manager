import { UserOperationsService } from "@cvm/core/services/db-user-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

export const userRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post("/whoami", forward(runtime, UserOperationsService, "whoami", "self"))
    .post(
      "/createPerson",
      forward(runtime, UserOperationsService, "createPerson", "users.manage")
    )
    .post(
      "/createLoginLink",
      forward(
        runtime,
        UserOperationsService,
        "createLoginLink",
        "login-link.create"
      )
    )
    .post(
      "/listUsers",
      forward(runtime, UserOperationsService, "listUsers", "admin")
    )
    .post(
      "/deactivateUser",
      forward(runtime, UserOperationsService, "deactivateUser", "users.manage")
    )
    .post(
      "/reactivateUser",
      forward(runtime, UserOperationsService, "reactivateUser", "users.manage")
    )
    .post(
      "/setAdmin",
      forward(runtime, UserOperationsService, "setAdmin", "users.manage")
    );
