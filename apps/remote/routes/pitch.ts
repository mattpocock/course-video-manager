import { PitchOperationsService } from "@cvm/core/services/db-pitch-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

/**
 * The `pitch` verb group: `cvm pitch list | get | create | update`.
 */
export const pitchRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/listPitches",
      forward(runtime, PitchOperationsService, "listPitches", "admin")
    )
    .post(
      "/getPitch",
      forward(runtime, PitchOperationsService, "getPitch", "admin")
    )
    .post(
      "/getPitchWithVideos",
      forward(runtime, PitchOperationsService, "getPitchWithVideos", "admin")
    )
    .post(
      "/createPitch",
      forward(runtime, PitchOperationsService, "createPitch", "admin")
    )
    .post(
      "/updatePitch",
      forward(runtime, PitchOperationsService, "updatePitch", "admin")
    );
