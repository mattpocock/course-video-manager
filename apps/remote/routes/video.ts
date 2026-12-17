import { VideoOperationsService } from "@cvm/core/services/db-video-operations.server";
import { Hono } from "hono";
import { forward, reads } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

/**
 * The `video` verb group: `cvm video list | get | tree | transcript |
 * create | move | update | archive | unarchive`.
 *
 * `getVideoDeepById` is here for `cvm file`, which resolves a Video's
 * `lineageId` over HTTP and then reads the Video Files directory off local
 * disk — domain data over the wire, bytes off the machine.
 * `getCommitThumbnailPathsByLineageId` is its too: `cvm file delete` refuses
 * a file a Commit's Thumbnail still names.
 */
export const videoRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/getAllStandaloneVideos",
      forward(
        runtime,
        VideoOperationsService,
        "getAllStandaloneVideos",
        "admin"
      )
    )
    .post(
      "/getArchivedStandaloneVideos",
      forward(
        runtime,
        VideoOperationsService,
        "getArchivedStandaloneVideos",
        "admin"
      )
    )
    .post(
      "/getVideoRowById",
      forward(
        runtime,
        VideoOperationsService,
        "getVideoRowById",
        reads(["video", 0])
      )
    )
    .post(
      "/getVideoWithClipsById",
      forward(
        runtime,
        VideoOperationsService,
        "getVideoWithClipsById",
        reads(["video", 0])
      )
    )
    .post(
      "/getVideoDeepById",
      forward(runtime, VideoOperationsService, "getVideoDeepById", "admin")
    )
    .post(
      "/getCommitThumbnailPathsByLineageId",
      forward(
        runtime,
        VideoOperationsService,
        "getCommitThumbnailPathsByLineageId",
        "admin"
      )
    )
    .post(
      "/createVideo",
      forward(runtime, VideoOperationsService, "createVideo", "draft.edit")
    )
    .post(
      "/createStandaloneVideo",
      forward(runtime, VideoOperationsService, "createStandaloneVideo", "admin")
    )
    .post(
      "/getRecordingSessionForCut",
      forward(
        runtime,
        VideoOperationsService,
        "getRecordingSessionForCut",
        "admin"
      )
    )
    .post(
      "/createShortFromRanges",
      forward(runtime, VideoOperationsService, "createShortFromRanges", "admin")
    )
    .post(
      "/linkVideoToPitch",
      forward(runtime, VideoOperationsService, "linkVideoToPitch", "admin")
    )
    .post(
      "/moveVideoToLesson",
      forward(
        runtime,
        VideoOperationsService,
        "moveVideoToLesson",
        "draft.edit"
      )
    )
    .post(
      "/updateVideoTitle",
      forward(runtime, VideoOperationsService, "updateVideoTitle", "draft.edit")
    )
    .post(
      "/updateVideoBody",
      forward(runtime, VideoOperationsService, "updateVideoBody", "draft.edit")
    )
    .post(
      "/updateVideoDescription",
      forward(
        runtime,
        VideoOperationsService,
        "updateVideoDescription",
        "draft.edit"
      )
    )
    .post(
      "/updateVideoSetupInstructions",
      forward(
        runtime,
        VideoOperationsService,
        "updateVideoSetupInstructions",
        "draft.edit"
      )
    )
    .post(
      "/updateVideoFields",
      forward(
        runtime,
        VideoOperationsService,
        "updateVideoFields",
        "draft.edit"
      )
    )
    .post(
      "/updateVideoFormat",
      forward(
        runtime,
        VideoOperationsService,
        "updateVideoFormat",
        "draft.edit"
      )
    )
    .post(
      "/deleteVideo",
      forward(runtime, VideoOperationsService, "deleteVideo", "draft.edit")
    )
    .post(
      "/unarchiveVideo",
      forward(runtime, VideoOperationsService, "unarchiveVideo", "draft.edit")
    );
