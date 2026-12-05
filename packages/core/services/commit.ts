import type { CourseVersionCommitState, courseVersions } from "../db/schema.js";

type CourseVersionRow = typeof courseVersions.$inferSelect;

type CommitStoredState = Exclude<CourseVersionCommitState, "draft">;

export type Draft = CourseVersionRow & { readonly commitState: "draft" };

export type Commit = CourseVersionRow & {
  readonly commitState: CommitStoredState;
};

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
  commits: ReadonlyArray<Commit>
): Branch => ({
  name: MAIN_BRANCH_NAME,
  draft,
  head: commits.reduce<Commit | undefined>(
    (newest, commit) =>
      newest === undefined || commit.createdAt > newest.createdAt
        ? commit
        : newest,
    undefined
  ),
});
