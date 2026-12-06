import type { PitchOperationsService } from "@/services/db-pitch-operations.server";
import { rpcMethod, type RemoteService, type RpcClient } from "./rpc-client";

export const pitchService = (client: RpcClient) =>
  ({
    _tag: "PitchOperationsService",
    listPitches: rpcMethod((json) =>
      client.rpc.pitch.listPitches.$post({ json })
    ),
    getPitch: rpcMethod((json) => client.rpc.pitch.getPitch.$post({ json })),
    getPitchWithVideos: rpcMethod((json) =>
      client.rpc.pitch.getPitchWithVideos.$post({ json })
    ),
    createPitch: rpcMethod((json) =>
      client.rpc.pitch.createPitch.$post({ json })
    ),
    updatePitch: rpcMethod((json) =>
      client.rpc.pitch.updatePitch.$post({ json })
    ),
    createVideoFromPitch: rpcMethod((json) =>
      client.rpc.pitch.createVideoFromPitch.$post({ json })
    ),
  }) satisfies RemoteService<PitchOperationsService>;
