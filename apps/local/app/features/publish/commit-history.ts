import {
  publishStatusOf,
  type Commit,
  type PublishStatus,
  type WithMaker,
} from "@cvm/core/services/commit";

export interface CommitHistoryRow {
  readonly id: string;
  readonly name: string;
  readonly publishStatus: PublishStatus;
  readonly createdAt: string;
  readonly madeBy: string;
  readonly revertable: boolean;
}

type CommitSummary = Pick<
  WithMaker<Commit>,
  "id" | "name" | "commitState" | "createdAt" | "madeBy" | "madeByBackfilled"
> & { readonly parents?: ReadonlyArray<unknown> };

const madeByLabel = (commit: CommitSummary): string => {
  if (commit.madeBy === null) return "unknown User";
  return commit.madeByBackfilled
    ? `${commit.madeBy.name} (backfilled)`
    : commit.madeBy.name;
};

export const toCommitHistory = (
  commitsNewestFirst: ReadonlyArray<CommitSummary>
): CommitHistoryRow[] =>
  commitsNewestFirst.map((commit) => ({
    id: commit.id,
    name: commit.name,
    publishStatus: publishStatusOf(commit),
    createdAt: commit.createdAt.toISOString(),
    madeBy: madeByLabel(commit),
    revertable: (commit.parents?.length ?? 0) > 0,
  }));
