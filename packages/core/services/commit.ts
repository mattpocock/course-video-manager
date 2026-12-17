import type { DraftOrCommitState, commits } from "../db/schema.js";

export interface CommitMaker {
  readonly id: string;
  readonly name: string;
}

export type DraftOrCommitRow = typeof commits.$inferSelect;

export type WithMaker<Row extends DraftOrCommitRow> = Row & {
  readonly madeBy: CommitMaker | null;
};

type CommitStoredState = Exclude<DraftOrCommitState, "draft">;

export type Draft = DraftOrCommitRow & { readonly commitState: "draft" };

export type Commit = DraftOrCommitRow & {
  readonly commitState: CommitStoredState;
};

export type PublishStatus = "none" | "in_progress" | "landed" | "failed";

const STORED_STATE_OF = {
  none: "committed",
  in_progress: "publishing",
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
  publishing: "in_progress",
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

export const isDraft = <Row extends DraftOrCommitRow>(
  row: Row
): row is Row & Draft => row.commitState === "draft";

export const isCommit = <Row extends DraftOrCommitRow>(
  row: Row
): row is Row & Commit => row.commitState !== "draft";

export const mainBranchOf = <C extends Commit>(
  draft: Draft,
  commits: ReadonlyArray<C>,
  headId: string | null
): Branch => ({
  name: MAIN_BRANCH_NAME,
  draft,
  head: commits.find((commit) => commit.id === headId),
});
