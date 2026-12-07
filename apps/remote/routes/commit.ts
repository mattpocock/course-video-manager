import { CommitOperationsService } from "@cvm/core/services/db-commit-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

export const commitRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/getDraftAndCommits",
      forward(runtime, CommitOperationsService, "getDraftAndCommits")
    )
    .post(
      "/getDraftOrCommitById",
      forward(runtime, CommitOperationsService, "getDraftOrCommitById")
    )
    .post(
      "/getVersionWithSections",
      forward(runtime, CommitOperationsService, "getVersionWithSections")
    )
    .post(
      "/resolveEntityRef",
      forward(runtime, CommitOperationsService, "resolveEntityRef")
    )
    .post(
      "/getCommits",
      forward(runtime, CommitOperationsService, "getCommits")
    )
    .post(
      "/getCommitById",
      forward(runtime, CommitOperationsService, "getCommitById")
    )
    .post(
      "/getCommitWithSections",
      forward(runtime, CommitOperationsService, "getCommitWithSections")
    )
    .post("/getDraft", forward(runtime, CommitOperationsService, "getDraft"))
    .post(
      "/commitDraft",
      forward(runtime, CommitOperationsService, "commitDraft")
    )
    .post(
      "/revertHeadCommit",
      forward(runtime, CommitOperationsService, "revertHeadCommit")
    )
    .post(
      "/findDraftSuccessor",
      forward(runtime, CommitOperationsService, "findDraftSuccessor")
    );
