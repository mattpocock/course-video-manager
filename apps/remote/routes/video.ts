import { VideoOperationsService } from "@cvm/core/services/db-video-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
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
      forward(runtime, VideoOperationsService, "getAllStandaloneVideos")
    )
    .post(
      "/getArchivedStandaloneVideos",
      forward(runtime, VideoOperationsService, "getArchivedStandaloneVideos")
    )
    .post(
      "/getVideoRowById",
      forward(runtime, VideoOperationsService, "getVideoRowById")
    )
    .post(
      "/getVideoWithClipsById",
      forward(runtime, VideoOperationsService, "getVideoWithClipsById")
    )
    .post(
      "/getVideoDeepById",
      forward(runtime, VideoOperationsService, "getVideoDeepById")
    )
    .post(
      "/getCommitThumbnailPathsByLineageId",
      forward(
        runtime,
        VideoOperationsService,
        "getCommitThumbnailPathsByLineageId"
      )
    )
    .post(
      "/createVideo",
      forward(runtime, VideoOperationsService, "createVideo")
    )
    .post(
      "/createStandaloneVideo",
      forward(runtime, VideoOperationsService, "createStandaloneVideo")
    )
    .post(
      "/getRecordingSessionForCut",
      forward(runtime, VideoOperationsService, "getRecordingSessionForCut")
    )
    .post(
      "/createShortFromRanges",
      forward(runtime, VideoOperationsService, "createShortFromRanges")
    )
    .post(
      "/linkVideoToPitch",
      forward(runtime, VideoOperationsService, "linkVideoToPitch")
    )
    .post(
      "/moveVideoToLesson",
      forward(runtime, VideoOperationsService, "moveVideoToLesson")
    )
    .post(
      "/updateVideoTitle",
      forward(runtime, VideoOperationsService, "updateVideoTitle")
    )
    .post(
      "/updateVideoBody",
      forward(runtime, VideoOperationsService, "updateVideoBody")
    )
    .post(
      "/updateVideoDescription",
      forward(runtime, VideoOperationsService, "updateVideoDescription")
    )
    .post(
      "/updateVideoSetupInstructions",
      forward(runtime, VideoOperationsService, "updateVideoSetupInstructions")
    )
    .post(
      "/updateVideoFields",
      forward(runtime, VideoOperationsService, "updateVideoFields")
    )
    .post(
      "/updateVideoFormat",
      forward(runtime, VideoOperationsService, "updateVideoFormat")
    )
    .post(
      "/deleteVideo",
      forward(runtime, VideoOperationsService, "deleteVideo")
    )
    .post(
      "/unarchiveVideo",
      forward(runtime, VideoOperationsService, "unarchiveVideo")
    );
