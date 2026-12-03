import { Effect, Schema } from "effect";
import { PitchOperationsService } from "@/services/db-pitch-operations.server";
import { makeAction } from "@/services/route-action.server";
import { data } from "react-router";
import { ExpectedRevFieldSchema } from "@/services/expected-rev-schema";

const updatableFields = [
  "title",
  "description",
  "contentPlan",
  "youtubeTitle",
  "youtubeThumbnailDescription",
  "newsletterTitle",
  "tweet",
  "priority",
  "effort",
] as const;

const updateSchema = Schema.Struct({
  field: Schema.Literal(...updatableFields),
  value: Schema.String,
  expectedRev: ExpectedRevFieldSchema,
});

export const action = makeAction({
  input: "formData",
  errors: { StaleWriteError: 409 },
  effect: ({ params, payload }) =>
    Effect.gen(function* () {
      const { field, value, expectedRev } =
        yield* Schema.decodeUnknown(updateSchema)(payload);

      const pitchOps = yield* PitchOperationsService;

      let coerced: string | number | boolean = value;
      if (field === "priority" || field === "effort") {
        coerced = Number(value);
        if (coerced !== 1 && coerced !== 2 && coerced !== 3) {
          return data(
            { error: `${field} must be 1, 2, or 3` },
            { status: 400 }
          );
        }
      }
      const pitch = yield* pitchOps.updatePitchField(
        params.pitchId!,
        field,
        coerced,
        expectedRev
      );
      return data({ pitch, rev: pitch.rev });
    }),
});
