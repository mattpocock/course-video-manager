import { EditLogService } from "@cvm/core/services/edit-log.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

export const editLogRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post("/listEdits", forward(runtime, EditLogService, "listEdits", "admin"))
    .post(
      "/recordVideoFileEdit",
      forward(runtime, EditLogService, "recordVideoFileEdit", "admin")
    );
