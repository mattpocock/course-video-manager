import { CommitOperationsService } from "@cvm/core/services/db-commit-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

/**
 * The `version` verb group: `cvm version list | get | tree`, plus the Draft
 * resolution every version-scoped read in the CLI does first.
 */
export const versionRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/getCourseVersions",
      forward(runtime, CommitOperationsService, "getDraftAndCommits")
    )
    .post(
      "/getCourseVersionById",
      forward(runtime, CommitOperationsService, "getDraftOrCommitById")
    )
    .post(
      "/getDraftVersion",
      forward(runtime, CommitOperationsService, "getDraft")
    )
    .post(
      "/getLatestCourseVersion",
      forward(runtime, CommitOperationsService, "getDraft")
    )
    .post(
      "/getVersionWithSections",
      forward(runtime, CommitOperationsService, "getVersionWithSections")
    )
    .post(
      "/findVersionSuccessor",
      forward(runtime, CommitOperationsService, "findVersionSuccessor")
    )
    .post(
      "/resolveEntityRef",
      forward(runtime, CommitOperationsService, "resolveEntityRef")
    );
