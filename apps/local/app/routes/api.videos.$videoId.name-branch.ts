import { Effect, Schema } from "effect";
import { BranchBarService } from "@cvm/core/services/branch-bar.server";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { NotFoundError } from "@cvm/core/services/db-service-errors";
import { makeAction } from "@/services/route-action.server";

const nameBranchSchema = Schema.Struct({ name: Schema.Trim });
const paramsSchema = Schema.Struct({ videoId: Schema.String });

export const action = makeAction({
  input: "formData",
  errors: { NotFoundError: 404, BranchRefusedError: 409, NotAllowedError: 403 },
  effect: ({ params, payload }) =>
    Effect.gen(function* () {
      const { name } = yield* Schema.decodeUnknown(nameBranchSchema)(payload);
      const { videoId } = yield* Schema.decodeUnknown(paramsSchema)(params);
      const bars = yield* BranchBarService;
      const bar = yield* bars.ofVideo(videoId);
      if (bar === null) {
        return yield* new NotFoundError({
          type: "nameBranch",
          params: { videoId },
          message: "Only a Course's Video is on a Branch.",
        });
      }
      const branches = yield* BranchOperationsService;
      const branch = yield* branches.createBranch(bar.courseId, name);
      const onBranch = yield* bars.ofVideo(videoId);
      const option = onBranch?.options.find((o) => o.param === branch.name);
      return {
        courseId: bar.courseId,
        branch: branch.name,
        videoId: option?.videoId ?? null,
      };
    }),
});
