import type { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import { rpcMethod, type RemoteService, type RpcClient } from "./rpc-client";

export const planningDiagramService = (client: RpcClient) =>
  ({
    _tag: "PlanningDiagramOperationsService",
    getPlanningDiagram: rpcMethod((json) =>
      client.rpc.course.getPlanningDiagram.$post({ json })
    ),
    listDiagramLayout: rpcMethod((json) =>
      client.rpc.course.listDiagramLayout.$post({ json })
    ),
    getLayoutRow: rpcMethod((json) =>
      client.rpc.course.getLayoutRow.$post({ json })
    ),
    setBox: rpcMethod((json) => client.rpc.course.setBox.$post({ json })),
    setSectionColour: rpcMethod((json) =>
      client.rpc.course.setSectionColour.$post({ json })
    ),
  }) satisfies RemoteService<PlanningDiagramOperationsService>;
