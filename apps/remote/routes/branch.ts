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
    )
    .post(
      "/createBranch",
      forward(runtime, BranchOperationsService, "createBranch", "branch.create")
    )
    .post(
      "/deleteBranch",
      forward(runtime, BranchOperationsService, "deleteBranch", "branch.delete")
    )
    .post(
      "/renameBranch",
      forward(runtime, BranchOperationsService, "renameBranch", "branch.rename")
    )
    .post(
      "/addBranchEditor",
      forward(
        runtime,
        BranchOperationsService,
        "addBranchEditor",
        "branch.editor.manage"
      )
    )
    .post(
      "/removeBranchEditor",
      forward(
        runtime,
        BranchOperationsService,
        "removeBranchEditor",
        "branch.editor.manage"
      )
    )
    .post(
      "/getBranchStatus",
      forward(
        runtime,
        BranchOperationsService,
        "getBranchStatus",
        reads(["course", 0])
      )
    )
    .post(
      "/getBranchDiff",
      forward(
        runtime,
        BranchOperationsService,
        "getBranchDiff",
        reads(["course", 0])
      )
    )
    .post(
      "/updateFromMain",
      forward(runtime, BranchOperationsService, "updateFromMain", "branch.edit")
    )
    .post(
      "/listConflicts",
      forward(
        runtime,
        BranchOperationsService,
        "listConflicts",
        reads(["course", 0])
      )
    )
    .post(
      "/resolveConflict",
      forward(
        runtime,
        BranchOperationsService,
        "resolveConflict",
        "branch.edit"
      )
    )
    .post(
      "/openChangeRequest",
      forward(
        runtime,
        BranchOperationsService,
        "openChangeRequest",
        "change-request.open"
      )
    )
    .post(
      "/listChangeRequests",
      forward(
        runtime,
        BranchOperationsService,
        "listChangeRequests",
        reads(["course", 0])
      )
    )
    .post(
      "/getChangeRequest",
      forward(
        runtime,
        BranchOperationsService,
        "getChangeRequest",
        readsThenNarrows((db, cr) =>
          authorizeRead(db, [{ kind: "course", id: cr.courseId }]).pipe(
            Effect.as(cr)
          )
        )
      )
    )
    .post(
      "/diffChangeRequest",
      forward(
        runtime,
        BranchOperationsService,
        "diffChangeRequest",
        readsThenNarrows((db, diff) =>
          authorizeRead(db, [
            { kind: "course", id: diff.changeRequest.courseId },
          ]).pipe(Effect.as(diff))
        )
      )
    )
    .post(
      "/mergeChangeRequest",
      forward(
        runtime,
        BranchOperationsService,
        "mergeChangeRequest",
        "change-request.merge"
      )
    )
    .post(
      "/closeChangeRequest",
      forward(
        runtime,
        BranchOperationsService,
        "closeChangeRequest",
        "change-request.open"
      )
    );
