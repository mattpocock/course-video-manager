import type { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import { rpcMethod, type RemoteService, type RpcClient } from "./rpc-client";

export const planningDiagramService = (client: RpcClient) =>
  ({
    _tag: "PlanningDiagramOperationsService",
    getPlanningDiagram: rpcMethod((json) =>
      client.rpc.course.getPlanningDiagram.$post({ json })
    ),
  }) satisfies RemoteService<PlanningDiagramOperationsService>;
