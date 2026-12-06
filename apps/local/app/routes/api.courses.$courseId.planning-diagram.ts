import { Effect, Schema } from "effect";
import { data } from "react-router";
import { PlanningDocumentSaveSchema } from "@/features/planning-diagram/goal-write-schema";
import { savePlanningDiagramDocument } from "@/features/planning-diagram/planning-diagram-writes.server";
import { makeAction } from "@/services/route-action.server";

export const action = makeAction({
  input: "json",
  effect: ({ params, payload }) =>
    Effect.gen(function* () {
      const save = yield* Schema.decodeUnknown(PlanningDocumentSaveSchema)(
        payload
      );
      const answer = yield* savePlanningDiagramDocument(
        params.courseId ?? "",
        save
      );
      return data(answer, { status: answer.ok ? 200 : 409 });
    }),
});
