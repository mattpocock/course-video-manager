import { Effect } from "effect";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { MAIN_BRANCH_NAME } from "@cvm/core/services/commit";
import type { CommitListRevertResult } from "@/features/publish/revert-action";

const refused = (error: { message: string }): CommitListRevertResult => ({
  refused: error.message,
});

export const revertFromCommitList = (input: {
  readonly commitId: string;
  readonly confirmed: boolean;
}) =>
  Effect.gen(function* () {
    if (!input.confirmed) {
      return refused({ message: "A Revert needs your confirmation." });
    }
    const commitOps = yield* CommitOperationsService;
    const revert = yield* commitOps.revertCommit(input.commitId);
    const result: CommitListRevertResult = {
      reverted: {
        branch: revert.branch,
        changeRequestId: revert.changeRequest.id,
        conflicts: revert.conflicts.length,
      },
    };
    return result;
  }).pipe(
    Effect.catchTags({
      RevertRefusedError: (error) => Effect.succeed(refused(error)),
      NotFoundError: (error) => Effect.succeed(refused(error)),
      NotAllowedError: (error) => Effect.succeed(refused(error)),
    })
  );

export const mainHeadOf = Effect.fn("mainHeadOf")(function* (courseId: string) {
  const branchOps = yield* BranchOperationsService;
  const branches = yield* branchOps.listBranches(courseId);
  const main = branches.find(
    (branch) => branch.name === MAIN_BRANCH_NAME && branch.state === "open"
  );
  return main?.head?.id ?? null;
});
