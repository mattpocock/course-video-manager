import { BranchBarService } from "@cvm/core/services/branch-bar.server";
import { branchParamOf } from "@/features/branch-bar/branch-param";
import { makeLoader } from "@/services/route-action.server";
import { Effect } from "effect";

export const loader = makeLoader({
  effect: ({ params, request }) =>
    Effect.flatMap(BranchBarService, (bars) =>
      bars.ofCourse(params.courseId ?? "", branchParamOf(request.url))
    ),
});
