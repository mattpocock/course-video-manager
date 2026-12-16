import { AgentOperationsService } from "@cvm/core/services/db-agent-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

export const agentRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/createAgent",
      forward(runtime, AgentOperationsService, "createAgent")
    )
    .post("/listAgents", forward(runtime, AgentOperationsService, "listAgents"))
    .post("/createKey", forward(runtime, AgentOperationsService, "createKey"))
    .post("/listKeys", forward(runtime, AgentOperationsService, "listKeys"))
    .post("/revokeKey", forward(runtime, AgentOperationsService, "revokeKey"));
