import { Clock, Effect, Schema } from "effect";
import { ACTIVITIES_BY_PRECEDENCE } from "@cvm/core/features/active-time/activity";
import { ActingUser } from "@cvm/core/services/acting-user";
import { recordActiveTimeSpans } from "@cvm/core/services/db-active-time.server";
import type { Database } from "@cvm/core/services/drizzle-service.server";

const MAX_AGO_MS = 7 * 24 * 60 * 60_000;
const MAX_SPANS = 200;

const AgoMs = Schema.Number.pipe(Schema.between(0, MAX_AGO_MS));
const RowId = Schema.NullOr(Schema.String.pipe(Schema.maxLength(255)));
const Route = Schema.optionalWith(
  Schema.NullOr(
    Schema.String.pipe(Schema.maxLength(255), Schema.startsWith("/"))
  ),
  { default: () => null }
);

const ActiveTimeRequest = Schema.Struct({
  spans: Schema.Array(
    Schema.Struct({
      id: Schema.UUID,
      activity: Schema.Literal(...ACTIVITIES_BY_PRECEDENCE),
      courseId: RowId,
      videoId: RowId,
      route: Route,
      startedAgoMs: AgoMs,
      endedAgoMs: AgoMs,
    }).pipe(
      Schema.filter((span) => span.startedAgoMs >= span.endedAgoMs, {
        message: () => "a span must end after it starts",
      })
    )
  ).pipe(Schema.maxItems(MAX_SPANS)),
});

export const recordActiveTimeRequest = Effect.fn("recordActiveTimeRequest")(
  function* (db: Database, payload: unknown) {
    const request = yield* Schema.decodeUnknown(ActiveTimeRequest)(payload, {
      onExcessProperty: "error",
    });
    const nowMs = yield* Clock.currentTimeMillis;
    const user = yield* ActingUser;
    yield* recordActiveTimeSpans(db, {
      nowMs,
      userId: user.id,
      spans: request.spans,
    });
    return { recorded: request.spans.length };
  }
);
