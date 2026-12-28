import { Effect } from "effect";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { MAIN_BRANCH_NAME } from "@cvm/core/services/commit";

export const mainHeadOf = Effect.fn("mainHeadOf")(function* (courseId: string) {
  const branchOps = yield* BranchOperationsService;
  const branches = yield* branchOps.listBranches(courseId);
  const main = branches.find(
    (branch) => branch.name === MAIN_BRANCH_NAME && branch.state === "open"
  );
  return main?.head?.id ?? null;
});
