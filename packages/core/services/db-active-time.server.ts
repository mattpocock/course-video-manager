import { sql, type SQL } from "drizzle-orm";
import { Clock, Effect } from "effect";
import { activeTimeSpans, clips, recordingSessions } from "../db/schema.js";
import {
  ACTIVITIES_BY_PRECEDENCE,
  type Activity,
} from "../features/active-time/activity.js";
import type { Database } from "./drizzle-service.server.js";
import { UnknownDBServiceError } from "./db-service-errors.js";

export interface ActiveTimeSpanSend {
  readonly id: string;
  readonly activity: Activity;
  readonly startedAgoMs: number;
  readonly endedAgoMs: number;
}

export interface ActiveTimeWindow {
  readonly from: string;
  readonly to: string;
  readonly seconds: Readonly<Record<Activity, number>>;
}

const RECORDING_SESSION_LONGEST = sql`interval '12 hours'`;

const instant = (ms: number) =>
  sql`to_timestamp(${ms}::double precision / 1000)`;

const dbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export const recordActiveTimeSpans = Effect.fn("recordActiveTimeSpans")(
  function* (
    db: Database,
    input: {
      readonly nowMs: number;
      readonly spans: ReadonlyArray<ActiveTimeSpanSend>;
    }
  ) {
    if (input.spans.length === 0) return;
    yield* dbCall(() =>
      db
        .insert(activeTimeSpans)
        .values(
          input.spans.map((span) => ({
            id: span.id,
            activity: span.activity,
            startedAt: instant(input.nowMs - span.startedAgoMs),
            endedAt: instant(input.nowMs - span.endedAgoMs),
          }))
        )
        .onConflictDoUpdate({
          target: activeTimeSpans.id,
          set: {
            endedAt: sql`greatest(${activeTimeSpans.endedAt}, excluded.ended_at)`,
          },
        })
    );
  }
);

export const getActiveTimeByActivity = Effect.fn("getActiveTimeByActivity")(
  function* (
    db: Database,
    input: {
      readonly nowMs: number;
      readonly timeZone: string;
      readonly days: number;
    }
  ) {
    const now = instant(input.nowMs);
    const tz = input.timeZone;
    const localMidnight = sql`date_trunc('day', ${now} AT TIME ZONE ${tz})`;
    const daysBack = (n: number) =>
      sql`(${localMidnight} - make_interval(days => ${n}::int))`;
    const currentFrom = sql`(${daysBack(input.days - 1)} AT TIME ZONE ${tz})`;
    const previousFrom = sql`(${daysBack(2 * input.days - 1)} AT TIME ZONE ${tz})`;
    const dateOf = (day: SQL) => sql`to_char(${day}::date, 'YYYY-MM-DD')`;
    const lastClipEnd = sql`(
      SELECT max(${clips.sourceEndTime}) FROM ${clips}
      WHERE ${clips.recordingSessionId} = ${recordingSessions.id}
    )`;
    const sessionEnd = sql`least(
      coalesce(
        ${recordingSessions.stoppedAt},
        CASE WHEN ${recordingSessions.status} = 'recording' THEN ${now}
             ELSE ${recordingSessions.startedAt}
               + make_interval(secs => coalesce(${lastClipEnd}, 0))
        END
      ),
      ${recordingSessions.startedAt} + ${RECORDING_SESSION_LONGEST}
    )`;
    const precedence = sql.raw(
      `CASE activity ${ACTIVITIES_BY_PRECEDENCE.map(
        (name, i) =>
          `WHEN '${name}' THEN ${ACTIVITIES_BY_PRECEDENCE.length - i}`
      ).join(" ")} END`
    );

    const [totals, bounds] = yield* Effect.all(
      [
        dbCall(() =>
          db.execute<{
            is_current: boolean;
            activity: Activity;
            seconds: number | string;
          }>(sql`
            WITH stretches AS (
              SELECT ${activeTimeSpans.activity} AS activity,
                     ${activeTimeSpans.startedAt} AS started_at,
                     ${activeTimeSpans.endedAt} AS ended_at
              FROM ${activeTimeSpans}
              WHERE ${activeTimeSpans.endedAt} > ${previousFrom}
                AND ${activeTimeSpans.startedAt} < ${now}
              UNION ALL
              SELECT 'filming', ${recordingSessions.startedAt}, ${sessionEnd}
              FROM ${recordingSessions}
              WHERE ${recordingSessions.startedAt} < ${now}
                AND ${recordingSessions.startedAt}
                  > ${previousFrom} - ${RECORDING_SESSION_LONGEST}
            ),
            ranked AS (
              SELECT ${precedence} AS precedence,
                     greatest(started_at, ${previousFrom}) AS started_at,
                     least(ended_at, ${now}) AS ended_at
              FROM stretches
            ),
            clipped AS (
              SELECT * FROM ranked WHERE ended_at > started_at
            ),
            instants AS (
              SELECT started_at AS at FROM clipped
              UNION SELECT ended_at FROM clipped
              UNION SELECT ${currentFrom}
            ),
            pieces AS (
              SELECT at AS started_at, lead(at) OVER (ORDER BY at) AS ended_at
              FROM instants
            ),
            counted AS (
              SELECT p.started_at, p.ended_at, max(c.precedence) AS precedence
              FROM pieces p
              JOIN clipped c
                ON c.started_at <= p.started_at AND c.ended_at >= p.ended_at
              WHERE p.ended_at IS NOT NULL
              GROUP BY p.started_at, p.ended_at
            )
            SELECT started_at >= ${currentFrom} AS is_current,
                   (ARRAY[${sql.raw(
                     [...ACTIVITIES_BY_PRECEDENCE]
                       .reverse()
                       .map((name) => `'${name}'`)
                       .join(", ")
                   )}])[precedence] AS activity,
                   sum(extract(epoch FROM ended_at - started_at)) AS seconds
            FROM counted
            GROUP BY 1, 2
          `)
        ),
        dbCall(() =>
          db.execute<{
            today: string;
            current_from: string;
            previous_from: string;
            previous_to: string;
          }>(sql`
            SELECT ${dateOf(localMidnight)} AS today,
                   ${dateOf(daysBack(input.days - 1))} AS current_from,
                   ${dateOf(daysBack(2 * input.days - 1))} AS previous_from,
                   ${dateOf(daysBack(input.days))} AS previous_to
          `)
        ),
      ],
      { concurrency: "unbounded" }
    );

    const sumOf = (isCurrent: boolean) => {
      const seconds: Record<Activity, number> = {
        filming: 0,
        editing: 0,
        "animatic-review": 0,
        planning: 0,
        other: 0,
      };
      for (const row of totals.rows) {
        if (row.is_current === isCurrent)
          seconds[row.activity] += Number(row.seconds);
      }
      return seconds;
    };
    const day = bounds.rows[0];
    if (day === undefined) {
      return yield* new UnknownDBServiceError({
        cause: "The window bounds query returned no row",
      });
    }

    return {
      days: input.days,
      timeZone: input.timeZone,
      current: { from: day.current_from, to: day.today, seconds: sumOf(true) },
      previous: {
        from: day.previous_from,
        to: day.previous_to,
        seconds: sumOf(false),
      },
    } satisfies {
      readonly days: number;
      readonly timeZone: string;
      readonly current: ActiveTimeWindow;
      readonly previous: ActiveTimeWindow;
    };
  }
);

export const makeGetActiveTimeByActivity = (db: Database) =>
  Effect.fn("getActiveTimeByActivityNow")(function* (input: {
    readonly timeZone: string;
    readonly days: number;
  }) {
    const nowMs = yield* Clock.currentTimeMillis;
    return yield* getActiveTimeByActivity(db, { ...input, nowMs });
  });
