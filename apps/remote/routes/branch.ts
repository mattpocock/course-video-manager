import { authorizeRead } from "@cvm/core/services/course-read.server";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { Effect } from "effect";
import { Hono } from "hono";
import { forward, reads, readsThenNarrows } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

export const branchRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/listBranches",
      forward(
        runtime,
        BranchOperationsService,
        "listBranches",
        reads(["course", 0])
      )
    )
    .post(
      "/getBranch",
      forward(
        runtime,
        BranchOperationsService,
        "getBranch",
        readsThenNarrows((db, branch) =>
          authorizeRead(db, [{ kind: "course", id: branch.courseId }]).pipe(
            Effect.as(branch)
          )
        )
      )
    );
