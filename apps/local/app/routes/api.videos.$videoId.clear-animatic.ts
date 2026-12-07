import { Effect } from "effect";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";
import { makeAction } from "@/services/route-action.server";

export const action = makeAction({
  errors: { NotFoundError: 404, VersionNotDraftError: 409 },
  effect: ({ params }) =>
    Effect.gen(function* () {
      const clipMockupOps = yield* ClipMockupOperationsService;
      return yield* clipMockupOps.clearAnimatic(params.videoId ?? "");
    }),
});
