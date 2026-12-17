import { BranchBarService } from "@cvm/core/services/branch-bar.server";
import { makeLoader } from "@/services/route-action.server";
import { Effect } from "effect";

export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.flatMap(BranchBarService, (bars) =>
      bars.ofVideo(params.videoId ?? "")
    ),
});
