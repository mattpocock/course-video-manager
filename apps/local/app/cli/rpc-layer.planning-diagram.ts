import type { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import { rpcMethod, type RemoteService, type RpcClient } from "./rpc-client";

export const planningDiagramService = (client: RpcClient) =>
  ({
    _tag: "PlanningDiagramOperationsService",
    getPlanningDiagram: rpcMethod((json) =>
      client.rpc.course.getPlanningDiagram.$post({ json })
    ),
    listPlacements: rpcMethod((json) =>
      client.rpc.course.listPlacements.$post({ json })
    ),
    getPlacement: rpcMethod((json) =>
      client.rpc.course.getPlacement.$post({ json })
    ),
    setPlacement: rpcMethod((json) =>
      client.rpc.course.setPlacement.$post({ json })
    ),
    setSectionColour: rpcMethod((json) =>
      client.rpc.course.setSectionColour.$post({ json })
    ),
  }) satisfies RemoteService<PlanningDiagramOperationsService>;
