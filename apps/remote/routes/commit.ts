import { CommitOperationsService } from "@cvm/core/services/db-commit-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

export const commitRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/getDraftAndCommits",
      forward(runtime, CommitOperationsService, "getDraftAndCommits", "admin")
    )
    .post(
      "/getDraftOrCommitById",
      forward(runtime, CommitOperationsService, "getDraftOrCommitById", "admin")
    )
    .post(
      "/getVersionWithSections",
      forward(
        runtime,
        CommitOperationsService,
        "getVersionWithSections",
        "admin"
      )
    )
    .post(
      "/resolveEntityRef",
      forward(
        runtime,
        CommitOperationsService,
        "resolveEntityRef",
        "course.read"
      )
    )
    .post(
      "/getCommits",
      forward(runtime, CommitOperationsService, "getCommits", "admin")
    )
    .post(
      "/getCommitById",
      forward(runtime, CommitOperationsService, "getCommitById", "admin")
    )
    .post(
      "/getCommitWithSections",
      forward(
        runtime,
        CommitOperationsService,
        "getCommitWithSections",
        "admin"
      )
    )
    .post(
      "/getDraft",
      forward(runtime, CommitOperationsService, "getDraft", "admin")
    )
    .post(
      "/commitDraft",
      forward(runtime, CommitOperationsService, "commitDraft", "commit.create")
    )
    .post(
      "/revertHeadCommit",
      forward(runtime, CommitOperationsService, "revertHeadCommit", "revert")
    )
    .post(
      "/findDraftSuccessor",
      forward(runtime, CommitOperationsService, "findDraftSuccessor", "admin")
    );
