import { Effect, Schema } from "effect";
import { data } from "react-router";
import { GoalWriteSchema } from "@/features/planning-diagram/goal-write-schema";
import { writePlanningGoal } from "@/features/planning-diagram/planning-goal-writes.server";
import { makeAction } from "@/services/route-action.server";

export const action = makeAction({
  input: "json",
  effect: ({ params, payload }) =>
    Effect.gen(function* () {
      const write = yield* Schema.decodeUnknown(GoalWriteSchema)(payload);
      const answer = yield* writePlanningGoal(params.courseId ?? "", write);
      return data(answer, { status: answer.ok ? 200 : 409 });
    }),
});
