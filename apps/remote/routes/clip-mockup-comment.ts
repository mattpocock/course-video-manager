import { ClipMockupCommentOperationsService } from "@cvm/core/services/db-clip-mockup-comment-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

/**
 * The `clip-mockup-comment` verb group: `cvm clip-mockup-comment add | list |
 * get | update | delete`.
 *
 * NOT LOCAL-ONLY, like `chapter`: a comment is a row and touches no
 * disk, so an agent on any box can read the author's notes for a Video.
 */
export const clipMockupCommentRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/listClipMockupCommentsByVideoId",
      forward(
        runtime,
        ClipMockupCommentOperationsService,
        "listClipMockupCommentsByVideoId",
        "admin"
      )
    )
    .post(
      "/getClipMockupCommentById",
      forward(
        runtime,
        ClipMockupCommentOperationsService,
        "getClipMockupCommentById",
        "admin"
      )
    )
    .post(
      "/createClipMockupComment",
      forward(
        runtime,
        ClipMockupCommentOperationsService,
        "createClipMockupComment",
        "admin"
      )
    )
    .post(
      "/updateClipMockupComment",
      forward(
        runtime,
        ClipMockupCommentOperationsService,
        "updateClipMockupComment",
        "admin"
      )
    )
    .post(
      "/deleteClipMockupComment",
      forward(
        runtime,
        ClipMockupCommentOperationsService,
        "deleteClipMockupComment",
        "admin"
      )
    );
