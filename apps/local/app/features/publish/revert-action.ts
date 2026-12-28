export type CommitListRevertResult =
  | {
      readonly reverted: {
        readonly branch: string;
        readonly changeRequestId: string;
        readonly conflicts: number;
      };
    }
  | { readonly refused: string };

export const revertConfirmDescription = (commitName: string) =>
  `This undoes "${commitName}" and keeps every Commit after it. It makes a new Branch holding the Revert and opens a Change Request for it; main changes only when someone with Can Merge merges that Change Request. What "${commitName}" added is archived, what it archived comes back, and what it edited goes back. Any Conflicts with later Commits wait on the Branch.`;

export const revertOutcome = (result: CommitListRevertResult): string =>
  "refused" in result
    ? result.refused
    : result.reverted.conflicts === 0
      ? `Reverted on Branch ${result.reverted.branch}. Its Change Request is open.`
      : `Reverted on Branch ${result.reverted.branch}, with ${result.reverted.conflicts} ${result.reverted.conflicts === 1 ? "Conflict" : "Conflicts"} to resolve there. Its Change Request is open.`;
