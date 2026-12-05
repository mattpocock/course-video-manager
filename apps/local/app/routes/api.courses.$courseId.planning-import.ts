import { Effect, Schema } from "effect";
import { data } from "react-router";
import { PrototypeImportSchema } from "@/features/planning-diagram/goal-write-schema";
import { importPlanningPrototype } from "@/features/planning-diagram/planning-prototype-import.server";
import { makeAction } from "@/services/route-action.server";

export const action = makeAction({
  input: "json",
  effect: ({ params, payload }) =>
    Effect.gen(function* () {
      const request = yield* Schema.decodeUnknown(PrototypeImportSchema)(
        payload
      );
      const answer = yield* importPlanningPrototype(
        params.courseId ?? "",
        request
      );
      return data(answer, { status: answer.ok ? 200 : 409 });
    }),
});
