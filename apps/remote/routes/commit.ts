import { CommitOperationsService } from "@cvm/core/services/db-commit-operations.server";
import {
  authorizeRead,
  authorizeResolvedRef,
} from "@cvm/core/services/course-read.server";
import { Effect } from "effect";
import { Hono } from "hono";
import { forward, reads, readsThenNarrows } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

export const commitRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/getDraftAndCommits",
      forward(runtime, CommitOperationsService, "getDraftAndCommits", "admin")
    )
    .post(
      "/getDraftOrCommitById",
      forward(
        runtime,
        CommitOperationsService,
        "getDraftOrCommitById",
        reads(["version", 0])
      )
    )
    .post(
      "/getVersionWithSections",
      forward(
        runtime,
        CommitOperationsService,
        "getVersionWithSections",
        reads(["version", 0])
      )
    )
    .post(
      "/resolveCommitRef",
      forward(
        runtime,
        CommitOperationsService,
        "resolveCommitRef",
        readsThenNarrows((db, id: string) =>
          Effect.as(authorizeRead(db, [{ kind: "version", id }]), id)
        )
      )
    )
    .post(
      "/resolveEntityRef",
      forward(
        runtime,
        CommitOperationsService,
        "resolveEntityRef",
        readsThenNarrows((db, resolution, [entity]) =>
          authorizeResolvedRef(db, resolution, entity)
        )
      )
    )
    .post(
      "/getCommits",
      forward(
        runtime,
        CommitOperationsService,
        "getCommits",
        reads(["course", 0])
      )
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
        reads(["version", 0])
      )
    )
    .post(
      "/getDraft",
      forward(
        runtime,
        CommitOperationsService,
        "getDraft",
        reads(["course", 0])
      )
    )
    .post(
      "/getTree",
      forward(runtime, CommitOperationsService, "getTree", reads(["course", 0]))
    )
    .post(
      "/commitDraft",
      forward(runtime, CommitOperationsService, "commitDraft", "commit.create")
    )
    .post(
      "/revertCommit",
      forward(runtime, CommitOperationsService, "revertCommit", "revert")
    )
    .post(
      "/findDraftSuccessor",
      forward(runtime, CommitOperationsService, "findDraftSuccessor", "admin")
    );
