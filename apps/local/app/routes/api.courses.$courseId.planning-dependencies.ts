import { Effect, Schema } from "effect";
import { data } from "react-router";
import { DependencyWriteSchema } from "@/features/planning-diagram/goal-write-schema";
import { writePlanningDependency } from "@/features/planning-diagram/planning-dependency-writes.server";
import { makeAction } from "@/services/route-action.server";

export const action = makeAction({
  input: "json",
  effect: ({ params, payload }) =>
    Effect.gen(function* () {
      const write = yield* Schema.decodeUnknown(DependencyWriteSchema)(payload);
      const answer = yield* writePlanningDependency(
        params.courseId ?? "",
        write
      );
      return data(answer, { status: answer.ok ? 200 : 409 });
    }),
});
