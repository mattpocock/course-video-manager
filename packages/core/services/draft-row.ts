import { eq, ne, sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";
import { commits } from "../db/schema.js";
import { MAIN_BRANCH_NAME } from "./commit.js";
import { readBranchName } from "./target-branch.js";

export const isDraftRow = eq(commits.commitState, "draft");

const onOpenBranchNamed = (name: string) =>
  sql`exists (select 1 from "course-video-manager_branch" b where b."id" = ${commits.branchId} and b."name" = ${name} and b."state" = 'open')`;

export const isDraftOfBranch = (name: string): SQL =>
  sql`(${isDraftRow} and ${onOpenBranchNamed(name)})`;

export const isMainDraftRow = isDraftOfBranch(MAIN_BRANCH_NAME);

export const isCommitOrDraftOf = (name: string): SQL =>
  sql`(${ne(commits.commitState, "draft")} or ${isDraftOfBranch(name)})`;

export const readDraftRow = Effect.map(readBranchName, isDraftOfBranch);

export const readCommitOrDraftRow = Effect.map(
  readBranchName,
  isCommitOrDraftOf
);
