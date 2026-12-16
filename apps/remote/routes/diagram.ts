import { DiagramOperationsService } from "@cvm/core/services/db-diagram-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

/**
 * The `diagram` verb group: `cvm diagram create` — a new Diagram, drawn by an
 * agent in the simple shape format and kept as Preserved Snapshots, the first
 * restored to the head; `snapshot add` — one more Preserved Snapshot, restored
 * to the head; `snapshot update` — redraws one snapshot no Clip has filmed,
 * in place; `render` — reads one snapshot to draw it; `get` — reads the
 * head and the timeline; `update`, `delete`, `restore` — rename, archive and
 * un-archive the Diagram through `updateDiagram`, never its drawings; `list`
 * — reads every Diagram's summary, and the palette's `searchDiagrams` for a
 * query.
 */
export const diagramRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/createDiagramFromSnapshots",
      forward(
        runtime,
        DiagramOperationsService,
        "createDiagramFromSnapshots",
        "admin"
      )
    )
    .post(
      "/addSnapshotToHead",
      forward(runtime, DiagramOperationsService, "addSnapshotToHead", "admin")
    )
    .post(
      "/updateSnapshot",
      forward(runtime, DiagramOperationsService, "updateSnapshot", "admin")
    )
    .post(
      "/getDiagram",
      forward(runtime, DiagramOperationsService, "getDiagram", "admin")
    )
    .post(
      "/updateDiagram",
      forward(runtime, DiagramOperationsService, "updateDiagram", "admin")
    )
    .post(
      "/getDiagramSnapshot",
      forward(runtime, DiagramOperationsService, "getDiagramSnapshot", "admin")
    )
    .post(
      "/listDiagramSummaries",
      forward(
        runtime,
        DiagramOperationsService,
        "listDiagramSummaries",
        "admin"
      )
    )
    .post(
      "/searchDiagrams",
      forward(runtime, DiagramOperationsService, "searchDiagrams", "admin")
    )
    .post(
      "/listSnapshotsWithClips",
      forward(
        runtime,
        DiagramOperationsService,
        "listSnapshotsWithClips",
        "admin"
      )
    );
