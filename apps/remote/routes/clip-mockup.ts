import { ClipMockupOperationsService } from "@cvm/core/services/db-clip-mockup-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

/**
 * The `clip-mockup` verb group: `cvm clip-mockup add | list | get | update |
 * move | delete`.
 *
 * Only the ROW half of each verb is here. The frame is a PNG on the author's
 * machine, so the CLI copies it in itself and sends this API nothing but the
 * path it chose, relative to the Clip Mockup directory.
 */
export const clipMockupRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/listClipMockupsByVideoId",
      forward(
        runtime,
        ClipMockupOperationsService,
        "listClipMockupsByVideoId",
        "admin"
      )
    )
    .post(
      "/readAnimatic",
      forward(runtime, ClipMockupOperationsService, "readAnimatic", "admin")
    )
    .post(
      "/listAnimaticOrder",
      forward(
        runtime,
        ClipMockupOperationsService,
        "listAnimaticOrder",
        "admin"
      )
    )
    .post(
      "/getClipMockupById",
      forward(
        runtime,
        ClipMockupOperationsService,
        "getClipMockupById",
        "admin"
      )
    )
    .post(
      "/getClipMockupsByIds",
      forward(
        runtime,
        ClipMockupOperationsService,
        "getClipMockupsByIds",
        "admin"
      )
    )
    .post(
      "/createClipMockups",
      forward(
        runtime,
        ClipMockupOperationsService,
        "createClipMockups",
        "draft.edit"
      )
    )
    .post(
      "/updateClipMockups",
      forward(
        runtime,
        ClipMockupOperationsService,
        "updateClipMockups",
        "draft.edit"
      )
    )
    .post(
      "/moveClipMockup",
      forward(
        runtime,
        ClipMockupOperationsService,
        "moveClipMockup",
        "draft.edit"
      )
    )
    .post(
      "/archiveClipMockups",
      forward(
        runtime,
        ClipMockupOperationsService,
        "archiveClipMockups",
        "draft.edit"
      )
    )
    .post(
      "/countActiveClipMockupsByVideoIds",
      forward(
        runtime,
        ClipMockupOperationsService,
        "countActiveClipMockupsByVideoIds",
        "admin"
      )
    )
    .post(
      "/clearAnimatic",
      forward(
        runtime,
        ClipMockupOperationsService,
        "clearAnimatic",
        "draft.edit"
      )
    );
