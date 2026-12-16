import { UserOperationsService } from "@cvm/core/services/db-user-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

export const userRoutes = (runtime: RemoteRuntime) =>
  new Hono().post(
    "/whoami",
    forward(runtime, UserOperationsService, "whoami", "self.read")
  );
