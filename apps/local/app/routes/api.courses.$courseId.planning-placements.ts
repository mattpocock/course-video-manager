import { Effect, Schema } from "effect";
import { data } from "react-router";
import { PlacementWriteSchema } from "@/features/planning-diagram/goal-write-schema";
import { writePlacement } from "@/features/planning-diagram/planning-diagram-writes.server";
import { makeAction } from "@/services/route-action.server";

export const action = makeAction({
  input: "json",
  errors: { NotFoundError: 404 },
  effect: ({ params, payload }) =>
    Effect.gen(function* () {
      const write = yield* Schema.decodeUnknown(PlacementWriteSchema)(payload);
      yield* writePlacement(params.courseId ?? "", write);
      return data({ ok: true });
    }),
});
