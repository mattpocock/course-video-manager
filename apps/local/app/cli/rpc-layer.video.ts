import type { VideoOperationsService } from "@/services/db-video-operations.server";
import { rpcMethod, type RemoteService, type RpcClient } from "./rpc-client";

export const videoService = (client: RpcClient) =>
  ({
    _tag: "VideoOperationsService",
    getAllStandaloneVideos: rpcMethod((json) =>
      client.rpc.video.getAllStandaloneVideos.$post({ json })
    ),
    getArchivedStandaloneVideos: rpcMethod((json) =>
      client.rpc.video.getArchivedStandaloneVideos.$post({ json })
    ),
    getVideoRowById: rpcMethod((json) =>
      client.rpc.video.getVideoRowById.$post({ json })
    ),
    getVideoWithClipsById: rpcMethod((json) =>
      client.rpc.video.getVideoWithClipsById.$post({ json })
    ),
    getVideoDeepById: rpcMethod((json) =>
      client.rpc.video.getVideoDeepById.$post({ json })
    ),
    getCommitThumbnailPathsByLineageId: rpcMethod((json) =>
      client.rpc.video.getCommitThumbnailPathsByLineageId.$post({ json })
    ),
    createVideo: rpcMethod((json) =>
      client.rpc.video.createVideo.$post({ json })
    ),
    createStandaloneVideo: rpcMethod((json) =>
      client.rpc.video.createStandaloneVideo.$post({ json })
    ),
    linkVideoToPitch: rpcMethod((json) =>
      client.rpc.video.linkVideoToPitch.$post({ json })
    ),
    getRecordingSessionForCut: rpcMethod((json) =>
      client.rpc.video.getRecordingSessionForCut.$post({ json })
    ),
    createShortFromRanges: rpcMethod((json) =>
      client.rpc.video.createShortFromRanges.$post({ json })
    ),
    moveVideoToLesson: rpcMethod((json) =>
      client.rpc.video.moveVideoToLesson.$post({ json })
    ),
    updateVideoTitle: rpcMethod((json) =>
      client.rpc.video.updateVideoTitle.$post({ json })
    ),
    updateVideoBody: rpcMethod((json) =>
      client.rpc.video.updateVideoBody.$post({ json })
    ),
    updateVideoDescription: rpcMethod((json) =>
      client.rpc.video.updateVideoDescription.$post({ json })
    ),
    updateVideoSetupInstructions: rpcMethod((json) =>
      client.rpc.video.updateVideoSetupInstructions.$post({ json })
    ),
    updateVideoFields: rpcMethod((json) =>
      client.rpc.video.updateVideoFields.$post({ json })
    ),
    updateVideoFormat: rpcMethod((json) =>
      client.rpc.video.updateVideoFormat.$post({ json })
    ),
    deleteVideo: rpcMethod((json) =>
      client.rpc.video.deleteVideo.$post({ json })
    ),
    unarchiveVideo: rpcMethod((json) =>
      client.rpc.video.unarchiveVideo.$post({ json })
    ),
  }) satisfies RemoteService<VideoOperationsService>;
