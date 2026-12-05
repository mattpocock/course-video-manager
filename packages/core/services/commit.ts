import type { CourseVersionCommitState, courseVersions } from "../db/schema.js";

type CourseVersionRow = typeof courseVersions.$inferSelect;

type CommitStoredState = Exclude<CourseVersionCommitState, "draft">;

export type Draft = CourseVersionRow & { readonly commitState: "draft" };

export type Commit = CourseVersionRow & {
  readonly commitState: CommitStoredState;
};

export type PublishStatus = "none" | "in_progress" | "landed" | "failed";

const STORED_STATE_OF = {
  none: "committed",
  in_progress: "pending",
  landed: "published",
  failed: "publish_failed",
} as const satisfies Record<PublishStatus, CommitStoredState>;

export type StoredStateOf<S extends PublishStatus> =
  (typeof STORED_STATE_OF)[S];

export const storedStateOf = <S extends PublishStatus>(
  status: S
): StoredStateOf<S> => STORED_STATE_OF[status];

const PUBLISH_STATUS_OF: Record<CommitStoredState, PublishStatus> = {
  committed: "none",
  pending: "in_progress",
  published: "landed",
  publish_failed: "failed",
};

export const publishStatusOf = (commit: {
  readonly commitState: CommitStoredState;
}): PublishStatus => PUBLISH_STATUS_OF[commit.commitState];

export interface Branch {
  readonly name: string;
  readonly head: Commit | undefined;
  readonly draft: Draft;
}

export const MAIN_BRANCH_NAME = "main";

export const isDraft = (row: CourseVersionRow): row is Draft =>
  row.commitState === "draft";

export const isCommit = (row: CourseVersionRow): row is Commit =>
  row.commitState !== "draft";

export const mainBranchOf = (
  draft: Draft,
  commitsNewestFirst: ReadonlyArray<Commit>
): Branch => ({
  name: MAIN_BRANCH_NAME,
  draft,
  head: commitsNewestFirst[0],
});
