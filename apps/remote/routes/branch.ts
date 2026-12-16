import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

export const branchRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/listBranches",
      forward(runtime, BranchOperationsService, "listBranches", "course.read")
    )
    .post(
      "/getBranch",
      forward(runtime, BranchOperationsService, "getBranch", "course.read")
    );
