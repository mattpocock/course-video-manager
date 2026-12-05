import { Effect, Schema } from "effect";
import { data } from "react-router";
import { LegacyImportSchema } from "@/features/planning-diagram/goal-write-schema";
import { importPlanningLegacy } from "@/features/planning-diagram/planning-legacy-import.server";
import { makeAction } from "@/services/route-action.server";

export const action = makeAction({
  input: "json",
  effect: ({ params, payload }) =>
    Effect.gen(function* () {
      const request = yield* Schema.decodeUnknown(LegacyImportSchema)(payload);
      const answer = yield* importPlanningLegacy(
        params.courseId ?? "",
        request
      );
      return data(answer, { status: answer.ok ? 200 : 409 });
    }),
});
