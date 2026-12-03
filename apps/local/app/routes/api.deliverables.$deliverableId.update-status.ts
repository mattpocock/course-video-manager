import { Effect, Schema } from "effect";
import { DeliverableOperationsService } from "@/services/db-deliverable-operations.server";
import { makeAction } from "@/services/route-action.server";
import { data } from "react-router";
import { ExpectedRevFieldSchema } from "@/services/expected-rev-schema";

const updateStatusSchema = Schema.Struct({
  status: Schema.Literal("planned", "done", "cancelled"),
  expectedRev: ExpectedRevFieldSchema,
});

export const action = makeAction({
  input: "formData",
  errors: { StaleWriteError: 409 },
  effect: ({ params, payload }) =>
    Effect.gen(function* () {
      const { status, expectedRev } =
        yield* Schema.decodeUnknown(updateStatusSchema)(payload);

      const deliverableOps = yield* DeliverableOperationsService;
      const deliverable = yield* deliverableOps.updateDeliverableStatus({
        id: params.deliverableId!,
        status,
        expectedRev,
      });

      return data({
        id: deliverable.id,
        status: deliverable.status,
        rev: deliverable.rev,
      });
    }),
});
