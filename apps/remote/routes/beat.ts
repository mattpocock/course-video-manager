import { BeatOperationsService } from "@cvm/core/services/db-beat-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

/**
 * The `beat` verb group: `cvm beat list | add | update | move | delete`.
 *
 * `update` is one route, `updateBeat`, so every flag it was given lands in one
 * guarded write with one Rev check. `add` links Learning Goals through
 * `setBeatLearningGoals`.
 */
export const beatRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/listBeatsByVideoId",
      forward(runtime, BeatOperationsService, "listBeatsByVideoId")
    )
    .post(
      "/listBeatsByScope",
      forward(runtime, BeatOperationsService, "listBeatsByScope")
    )
    .post(
      "/getBeatById",
      forward(runtime, BeatOperationsService, "getBeatById")
    )
    .post("/createBeat", forward(runtime, BeatOperationsService, "createBeat"))
    .post("/updateBeat", forward(runtime, BeatOperationsService, "updateBeat"))
    .post("/renameBeat", forward(runtime, BeatOperationsService, "renameBeat"))
    .post(
      "/setBeatDescription",
      forward(runtime, BeatOperationsService, "setBeatDescription")
    )
    .post(
      "/setBeatKind",
      forward(runtime, BeatOperationsService, "setBeatKind")
    )
    .post(
      "/setBeatLearningGoals",
      forward(runtime, BeatOperationsService, "setBeatLearningGoals")
    )
    .post("/moveBeat", forward(runtime, BeatOperationsService, "moveBeat"))
    .post("/deleteBeat", forward(runtime, BeatOperationsService, "deleteBeat"));
