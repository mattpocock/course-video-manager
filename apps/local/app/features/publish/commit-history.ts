import { commitMessageSummary } from "@cvm/core/services/commit-message";
import { shortCommitId } from "@cvm/core/services/commit-short-id";
import {
  publishStatusOf,
  type Commit,
  type PublishStatus,
  type WithMaker,
} from "@cvm/core/services/commit";

export interface CommitHistoryRow {
  readonly id: string;
  readonly shortId: string;
  readonly name: string;
  readonly publishStatus: PublishStatus;
  readonly createdAt: string;
  readonly madeBy: string;
  readonly revertable: boolean;
}

type CommitSummary = Pick<
  WithMaker<Commit>,
  "id" | "message" | "commitState" | "createdAt" | "madeBy" | "madeByBackfilled"
> & { readonly parents?: ReadonlyArray<{ readonly parentId: string }> };

const madeByLabel = (commit: CommitSummary): string => {
  if (commit.madeBy === null) return "unknown User";
  return commit.madeByBackfilled
    ? `${commit.madeBy.name} (backfilled)`
    : commit.madeBy.name;
};

const historyOf = (
  commits: ReadonlyArray<CommitSummary>,
  headId: string | null
): ReadonlySet<string> => {
  const parentsOf = new Map(
    commits.map((commit) => [
      commit.id,
      (commit.parents ?? []).map((parent) => parent.parentId),
    ])
  );
  const seen = new Set<string>();
  const pending = headId === null ? [] : [headId];
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    if (seen.has(id)) continue;
    seen.add(id);
    pending.push(...(parentsOf.get(id) ?? []));
  }
  return seen;
};

export const toCommitHistory = (
  commitsNewestFirst: ReadonlyArray<CommitSummary>,
  mainHeadId: string | null
): CommitHistoryRow[] => {
  const onMain = historyOf(commitsNewestFirst, mainHeadId);
  return commitsNewestFirst.map((commit) => ({
    id: commit.id,
    shortId: shortCommitId(commit.id),
    name: commitMessageSummary(commit.message),
    publishStatus: publishStatusOf(commit),
    createdAt: commit.createdAt.toISOString(),
    madeBy: madeByLabel(commit),
    revertable: onMain.has(commit.id) && (commit.parents?.length ?? 0) > 0,
  }));
};

export const mainHeadCommitOf = <C extends { readonly id: string }>(
  commits: ReadonlyArray<C>,
  mainHeadId: string | null
): C | null => commits.find((commit) => commit.id === mainHeadId) ?? null;
