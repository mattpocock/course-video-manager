import { Effect, Schema } from "effect";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { makeAction } from "@/services/route-action.server";

const nameBranchSchema = Schema.Struct({ name: Schema.Trim });
const paramsSchema = Schema.Struct({ courseId: Schema.String });

export const action = makeAction({
  input: "formData",
  errors: { BranchRefusedError: 409, NotAllowedError: 403 },
  effect: ({ params, payload }) =>
    Effect.gen(function* () {
      const { name } = yield* Schema.decodeUnknown(nameBranchSchema)(payload);
      const { courseId } = yield* Schema.decodeUnknown(paramsSchema)(params);
      const branches = yield* BranchOperationsService;
      const branch = yield* branches.createBranch(courseId, name);
      return { courseId, branch: branch.name, videoId: null };
    }),
});
