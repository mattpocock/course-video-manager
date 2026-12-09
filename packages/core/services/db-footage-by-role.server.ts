import { sql } from "drizzle-orm";
import { Clock, Effect } from "effect";
import {
  clips,
  commits,
  courses,
  lessons,
  sections,
  videos,
} from "../db/schema.js";
import type { CourseRole } from "../features/courses/course-role.js";
import type { Database } from "./drizzle-service.server.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import {
  footageFilmedAt,
  isCountedOrigin,
  isCurrentWork,
} from "./db-footage-stats.server.js";

export type FootageRole = CourseRole | "unclassified";

export interface FootageRoleWindow {
  readonly from: string;
  readonly to: string;
  readonly seconds: Readonly<Record<FootageRole, number>>;
}

export const getFootageByRole = Effect.fn("getFootageByRole")(function* (
  db: Database,
  input: {
    readonly nowMs: number;
    readonly timeZone: string;
    readonly days: number;
  }
) {
  const now = sql`to_timestamp(${input.nowMs}::double precision / 1000)`;
  const tz = input.timeZone;
  const localMidnight = sql`date_trunc('day', ${now} AT TIME ZONE ${tz})`;
  const daysBack = (n: number) =>
    sql`(${localMidnight} - make_interval(days => ${n}::int))`;
  const currentFrom = daysBack(input.days - 1);
  const previousFrom = daysBack(2 * input.days - 1);
  const filmedAt = footageFilmedAt();
  const role = sql<FootageRole>`CASE
    WHEN ${videos.lessonId} IS NOT NULL THEN coalesce(${courses.role}, 'unclassified')
    WHEN ${videos.pitchId} IS NOT NULL THEN 'internal'
    ELSE 'audience'
  END`;
  const dateOf = (day: ReturnType<typeof sql>) =>
    sql`to_char(${day}::date, 'YYYY-MM-DD')`;

  const [totals, bounds] = yield* Effect.all(
    [
      Effect.tryPromise({
        try: () =>
          db.execute<{
            is_current: boolean;
            role: FootageRole;
            seconds: number | string;
          }>(sql`
            WITH segments AS (
              SELECT min(${filmedAt}) AS filmed_at,
                     (array_agg(${role} ORDER BY ${filmedAt}, ${clips.id}))[1] AS role,
                     greatest(${clips.sourceEndTime} - ${clips.sourceStartTime}, 0) AS seconds
              FROM ${clips}
              JOIN ${videos} ON ${videos.id} = ${clips.videoId}
              LEFT JOIN ${lessons} ON ${lessons.id} = ${videos.lessonId}
              LEFT JOIN ${sections} ON ${sections.id} = ${lessons.sectionId}
              LEFT JOIN ${commits} ON ${commits.id} = ${sections.commitId}
              LEFT JOIN ${courses} ON ${courses.id} = ${commits.repoId}
              WHERE ${filmedAt} >= ${previousFrom} AT TIME ZONE ${tz}
                AND ${isCountedOrigin()}
                AND ${clips.archived} = false
                AND ${isCurrentWork()}
              GROUP BY ${clips.videoFilename}, ${clips.sourceStartTime}, ${clips.sourceEndTime}
            )
            SELECT filmed_at >= ${currentFrom} AT TIME ZONE ${tz} AS is_current,
                   role,
                   sum(seconds) AS seconds
            FROM segments
            GROUP BY 1, 2
          `),
        catch: (cause) => new UnknownDBServiceError({ cause }),
      }),
      Effect.tryPromise({
        try: () =>
          db.execute<{
            today: string;
            current_from: string;
            previous_from: string;
            previous_to: string;
          }>(sql`
            SELECT ${dateOf(localMidnight)} AS today,
                   ${dateOf(currentFrom)} AS current_from,
                   ${dateOf(previousFrom)} AS previous_from,
                   ${dateOf(daysBack(input.days))} AS previous_to
          `),
        catch: (cause) => new UnknownDBServiceError({ cause }),
      }),
    ],
    { concurrency: "unbounded" }
  );

  const sumOf = (isCurrent: boolean) => {
    const seconds = { revenue: 0, audience: 0, internal: 0, unclassified: 0 };
    for (const row of totals.rows) {
      if (row.is_current === isCurrent)
        seconds[row.role] += Number(row.seconds);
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
    readonly current: FootageRoleWindow;
    readonly previous: FootageRoleWindow;
  };
});

export const makeGetFootageByRole = (db: Database) =>
  Effect.fn("getFootageByRoleNow")(function* (input: {
    readonly timeZone: string;
    readonly days: number;
  }) {
    const nowMs = yield* Clock.currentTimeMillis;
    return yield* getFootageByRole(db, { ...input, nowMs });
  });
