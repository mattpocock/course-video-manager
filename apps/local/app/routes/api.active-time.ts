import { Effect } from "effect";
import { DrizzleService } from "@/services/drizzle-service.server";
import { makeAction } from "@/services/route-action.server";
import { recordActiveTimeRequest } from "@/services/active-time-request.server";

export const action = makeAction({
  input: "json",
  effect: ({ payload }) =>
    Effect.flatMap(DrizzleService, (db) =>
      recordActiveTimeRequest(db, payload)
    ),
});
