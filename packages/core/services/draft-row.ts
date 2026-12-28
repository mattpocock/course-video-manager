import { eq, ne, sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";
import { commits } from "../db/schema.js";
import { MAIN_BRANCH_NAME } from "./commit.js";
import { readBranchName } from "./target-branch.js";

export const isDraftRow = eq(commits.commitState, "draft");

const onOpenBranchNamed = (name: string) =>
  sql`exists (select 1 from "course-video-manager_branch" b where b."id" = ${commits.branchId} and b."name" = ${name} and b."state" = 'open')`;

const NO_ROW = sql`false`;

export const isDraftOfBranch = (name: string): SQL =>
  name === MAIN_BRANCH_NAME
    ? NO_ROW
    : sql`(${isDraftRow} and ${onOpenBranchNamed(name)})`;

const isMainHeadRow = sql`${commits.id} = (select b."head_commit_id" from "course-video-manager_branch" b where b."course_id" = ${commits.repoId} and b."name" = ${MAIN_BRANCH_NAME} and b."state" = 'open')`;

export const isTreeOfBranch = (name: string): SQL =>
  name === MAIN_BRANCH_NAME ? isMainHeadRow : isDraftOfBranch(name);

export const isCommitOrOpenDraft: SQL = sql`(${ne(commits.commitState, "draft")} or (${isDraftRow} and exists (select 1 from "course-video-manager_branch" b where b."id" = ${commits.branchId} and b."state" = 'open')))`;

export const isCommitOrDraftOf = (name: string): SQL =>
  sql`(${ne(commits.commitState, "draft")} or ${isDraftOfBranch(name)})`;

export const readDraftRow = Effect.map(readBranchName, isDraftOfBranch);

export const readTreeRow = Effect.map(readBranchName, isTreeOfBranch);

export const readCommitOrDraftRow = Effect.map(
  readBranchName,
  isCommitOrDraftOf
);
