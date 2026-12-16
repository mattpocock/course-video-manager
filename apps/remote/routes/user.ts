import { UserOperationsService } from "@cvm/core/services/db-user-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

export const userRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post("/whoami", forward(runtime, UserOperationsService, "whoami"))
    .post(
      "/createPerson",
      forward(runtime, UserOperationsService, "createPerson")
    )
    .post(
      "/createLoginLink",
      forward(runtime, UserOperationsService, "createLoginLink")
    )
    .post("/listUsers", forward(runtime, UserOperationsService, "listUsers"))
    .post(
      "/deactivateUser",
      forward(runtime, UserOperationsService, "deactivateUser")
    )
    .post(
      "/reactivateUser",
      forward(runtime, UserOperationsService, "reactivateUser")
    )
    .post("/setAdmin", forward(runtime, UserOperationsService, "setAdmin"));
