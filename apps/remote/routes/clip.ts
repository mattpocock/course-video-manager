import { ClipOperationsService } from "@cvm/core/services/db-clip-operations.server";
import { Hono } from "hono";
import { forward, reads } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

/**
 * The `clip` verb group: `cvm clip list | get | add | update | split | move | delete |
 * restore | words | edit-transcript | layer`.
 *
 * `listTimelineOrder` is what `move` and `add` position against — Clips and
 * Chapters share one fractional order key, so the anchor an agent names may be
 * either.
 */
export const clipRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/getClipsByIds",
      forward(
        runtime,
        ClipOperationsService,
        "getClipsByIds",
        reads(["clip", 0])
      )
    )
    .post(
      "/createClip",
      forward(runtime, ClipOperationsService, "createClip", "draft.edit")
    )
    .post(
      "/listTimelineOrder",
      forward(
        runtime,
        ClipOperationsService,
        "listTimelineOrder",
        reads(["video", 0])
      )
    )
    .post(
      "/updateClip",
      forward(runtime, ClipOperationsService, "updateClip", "draft.edit")
    )
    .post(
      "/retimeClip",
      forward(runtime, ClipOperationsService, "retimeClip", "draft.edit")
    )
    .post(
      "/splitClip",
      forward(runtime, ClipOperationsService, "splitClip", "draft.edit")
    )
    .post(
      "/setClipZoom",
      forward(runtime, ClipOperationsService, "setClipZoom", "draft.edit")
    )
    .post(
      "/moveClipToPosition",
      forward(
        runtime,
        ClipOperationsService,
        "moveClipToPosition",
        "draft.edit"
      )
    )
    .post(
      "/moveClipToVideo",
      forward(runtime, ClipOperationsService, "moveClipToVideo", "draft.edit")
    )
    .post(
      "/archiveClip",
      forward(runtime, ClipOperationsService, "archiveClip", "draft.edit")
    )
    .post(
      "/restoreClip",
      forward(runtime, ClipOperationsService, "restoreClip", "draft.edit")
    )
    .post(
      "/listTranscriptWords",
      forward(
        runtime,
        ClipOperationsService,
        "listTranscriptWords",
        reads(["clip", 0])
      )
    )
    .post(
      "/replaceTranscriptWords",
      forward(
        runtime,
        ClipOperationsService,
        "replaceTranscriptWords",
        "draft.edit"
      )
    )
    .post(
      "/setClipText",
      forward(runtime, ClipOperationsService, "setClipText", "draft.edit")
    )
    .post(
      "/listClipLayers",
      forward(
        runtime,
        ClipOperationsService,
        "listClipLayers",
        reads(["clip", 0])
      )
    )
    .post(
      "/setClipLayers",
      forward(runtime, ClipOperationsService, "setClipLayers", "draft.edit")
    );
