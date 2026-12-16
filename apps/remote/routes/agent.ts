import { AgentOperationsService } from "@cvm/core/services/db-agent-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

export const agentRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/createAgent",
      forward(runtime, AgentOperationsService, "createAgent", "agent.create")
    )
    .post(
      "/listAgents",
      forward(runtime, AgentOperationsService, "listAgents", "self")
    )
    .post(
      "/createKey",
      forward(runtime, AgentOperationsService, "createKey", "agent-key.create")
    )
    .post(
      "/listKeys",
      forward(runtime, AgentOperationsService, "listKeys", "self")
    )
    .post(
      "/revokeKey",
      forward(runtime, AgentOperationsService, "revokeKey", "self")
    );
