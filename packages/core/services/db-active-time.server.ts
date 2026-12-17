import { sql, type SQL } from "drizzle-orm";
import { Clock, Effect } from "effect";
import {
  activeTimeSpans,
  branches,
  clips,
  commits,
  courses,
  lessons,
  recordingSessions,
  sections,
  users,
  videos,
} from "../db/schema.js";
import type { CourseRole } from "../features/courses/course-role.js";
import {
  ACTIVITIES_AS_SQL_LIST,
  type ActiveTimeSpanSend,
  type Activity,
} from "../features/active-time/activity.js";
import { makeDbCall as dbCall } from "./db-job-calls.server.js";
import type { Database } from "./drizzle-service.server.js";
import { UnknownDBServiceError } from "./db-service-errors.js";

export type ActivitySeconds = Readonly<Record<Activity, number>>;

export interface ActiveTimeCourse {
  readonly courseId: string;
  readonly name: string;
  readonly role: CourseRole | null;
  readonly seconds: ActivitySeconds;
}

export interface ActiveTimeRoute {
  readonly route: string | null;
  readonly seconds: ActivitySeconds;
}

export interface ActiveTimeBranch {
  readonly branchId: string | null;
  readonly name: string | null;
  readonly courseId: string | null;
  readonly courseName: string | null;
  readonly seconds: ActivitySeconds;
}

export interface ActiveTimeUser {
  readonly userId: string | null;
  readonly name: string | null;
  readonly seconds: ActivitySeconds;
}

export interface ActiveTimeWindow {
  readonly from: string;
  readonly to: string;
  readonly seconds: ActivitySeconds;
  readonly courses: ReadonlyArray<ActiveTimeCourse>;
  readonly routes: ReadonlyArray<ActiveTimeRoute>;
  readonly branches: ReadonlyArray<ActiveTimeBranch>;
  readonly users: ReadonlyArray<ActiveTimeUser>;
  readonly unattributed: ActivitySeconds;
}

const RECORDING_SESSION_LONGEST = sql`interval '12 hours'`;

const instant = (ms: number) =>
  sql`to_timestamp(${ms}::double precision / 1000)`;

const courseOfVideo = (videoId: SQL) => sql`(
  SELECT m.course_id FROM ${videos} v
  JOIN ${lessons} l ON l.id = v.lesson_id
  JOIN ${sections} s ON s.id = l.section_id
  JOIN ${commits} m ON m.id = s.commit_id
  WHERE v.id = ${videoId}
)`;

const branchOfVideo = (videoId: SQL) => sql`(
  SELECT m.branch_id FROM ${videos} v
  JOIN ${lessons} l ON l.id = v.lesson_id
  JOIN ${sections} s ON s.id = l.section_id
  JOIN ${commits} m ON m.id = s.commit_id
  WHERE v.id = ${videoId}
)`;

const mainOfCourse = (courseId: SQL) => sql`(
  SELECT b.id FROM ${branches} b
  WHERE b.course_id = ${courseId} AND b.name = 'main' AND b.state = 'open'
)`;

const emptySeconds = (): Record<Activity, number> => ({
  filming: 0,
  diagramming: 0,
  editing: 0,
  "video-review": 0,
  "animatic-review": 0,
  planning: 0,
  other: 0,
});

export const recordActiveTimeSpans = Effect.fn("recordActiveTimeSpans")(
  function* (
    db: Database,
    input: {
      readonly nowMs: number;
      readonly userId: string | null;
      readonly spans: ReadonlyArray<ActiveTimeSpanSend>;
    }
  ) {
    if (input.spans.length === 0) return;
    yield* dbCall(() =>
      db
        .insert(activeTimeSpans)
        .values(
          input.spans.map((span) => {
            const course = sql`coalesce(
              (SELECT c.id FROM ${courses} c WHERE c.id = ${span.courseId}),
              ${courseOfVideo(sql`${span.videoId}`)}
            )`;
            return {
              id: span.id,
              activity: span.activity,
              courseId: course,
              videoId: sql`(SELECT v.id FROM ${videos} v WHERE v.id = ${span.videoId})`,
              route: span.route,
              branchId: sql`coalesce(
              ${branchOfVideo(sql`${span.videoId}`)},
              ${mainOfCourse(course)}
            )`,
              userId: sql`(SELECT u.id FROM ${users} u WHERE u.id = ${input.userId})`,
              startedAt: instant(input.nowMs - span.startedAgoMs),
              endedAt: instant(input.nowMs - span.endedAgoMs),
            };
          })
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
    const activities = sql.raw(`ARRAY[${ACTIVITIES_AS_SQL_LIST}]`);

    const [totals, bounds] = yield* Effect.all(
      [
        dbCall(() =>
          db.execute<{
            is_current: boolean;
            activity: Activity;
            course_id: string | null;
            course_name: string | null;
            course_role: CourseRole | null;
            route: string | null;
            branch_id: string | null;
            branch_name: string | null;
            branch_course_id: string | null;
            branch_course_name: string | null;
            user_id: string | null;
            user_name: string | null;
            seconds: number | string;
          }>(sql`
            WITH stretches AS (
              SELECT ${activeTimeSpans.activity} AS activity,
                     ${activeTimeSpans.courseId} AS course_id,
                     ${activeTimeSpans.route} AS route,
                     ${activeTimeSpans.branchId} AS branch_id,
                     ${activeTimeSpans.userId} AS user_id,
                     ${activeTimeSpans.startedAt} AS started_at,
                     ${activeTimeSpans.endedAt} AS ended_at
              FROM ${activeTimeSpans}
              WHERE ${activeTimeSpans.endedAt} > ${previousFrom}
                AND ${activeTimeSpans.startedAt} < ${now}
              UNION ALL
              SELECT 'filming',
                     ${courseOfVideo(sql`${recordingSessions.videoId}`)},
                     NULL,
                     ${branchOfVideo(sql`${recordingSessions.videoId}`)},
                     NULL,
                     ${recordingSessions.startedAt},
                     ${sessionEnd}
              FROM ${recordingSessions}
              WHERE ${recordingSessions.startedAt} < ${now}
                AND ${recordingSessions.startedAt}
                  > ${previousFrom} - ${RECORDING_SESSION_LONGEST}
            ),
            ranked AS (
              SELECT array_position(${activities}, activity) AS rank,
                     course_id,
                     route,
                     branch_id,
                     user_id,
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
              SELECT p.started_at, p.ended_at, min(c.rank) AS rank,
                     (array_agg(c.course_id ORDER BY c.rank, c.course_id IS NULL, c.course_id))[1]
                       AS course_id,
                     (array_agg(c.route ORDER BY c.rank, c.route IS NULL, c.route))[1]
                       AS route,
                     (array_agg(c.branch_id ORDER BY c.rank, c.branch_id IS NULL, c.branch_id))[1]
                       AS branch_id,
                     (array_agg(c.user_id ORDER BY c.rank, c.user_id IS NULL, c.user_id))[1]
                       AS user_id
              FROM pieces p
              JOIN clipped c
                ON c.started_at <= p.started_at AND c.ended_at >= p.ended_at
              WHERE p.ended_at IS NOT NULL
              GROUP BY p.started_at, p.ended_at
            )
            SELECT counted.started_at >= ${currentFrom} AS is_current,
                   (${activities})[counted.rank] AS activity,
                   counted.course_id,
                   course.name AS course_name,
                   course.role AS course_role,
                   counted.route,
                   counted.branch_id,
                   branch.name AS branch_name,
                   branch.course_id AS branch_course_id,
                   branch_course.name AS branch_course_name,
                   counted.user_id,
                   person.name AS user_name,
                   sum(extract(epoch FROM counted.ended_at - counted.started_at))
                     AS seconds
            FROM counted
            LEFT JOIN ${courses} course ON course.id = counted.course_id
            LEFT JOIN ${branches} branch ON branch.id = counted.branch_id
            LEFT JOIN ${courses} branch_course
              ON branch_course.id = branch.course_id
            LEFT JOIN ${users} person ON person.id = counted.user_id
            GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12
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

    const windowOf = (isCurrent: boolean) => {
      const seconds = emptySeconds();
      const unattributed = emptySeconds();
      const byCourse = new Map<
        string,
        Omit<ActiveTimeCourse, "seconds"> & {
          seconds: Record<Activity, number>;
        }
      >();
      const byRoute = new Map<string | null, Record<Activity, number>>();
      const byBranch = new Map<
        string | null,
        Omit<ActiveTimeBranch, "seconds"> & {
          seconds: Record<Activity, number>;
        }
      >();
      const byUser = new Map<
        string | null,
        Omit<ActiveTimeUser, "seconds"> & {
          seconds: Record<Activity, number>;
        }
      >();
      for (const row of totals.rows) {
        if (row.is_current !== isCurrent) continue;
        const value = Number(row.seconds);
        seconds[row.activity] += value;
        const branch = byBranch.get(row.branch_id) ?? {
          branchId: row.branch_id,
          name: row.branch_name,
          courseId: row.branch_course_id,
          courseName: row.branch_course_name,
          seconds: emptySeconds(),
        };
        branch.seconds[row.activity] += value;
        byBranch.set(row.branch_id, branch);
        const user = byUser.get(row.user_id) ?? {
          userId: row.user_id,
          name: row.user_name,
          seconds: emptySeconds(),
        };
        user.seconds[row.activity] += value;
        byUser.set(row.user_id, user);
        const routeSeconds = byRoute.get(row.route) ?? emptySeconds();
        routeSeconds[row.activity] += value;
        byRoute.set(row.route, routeSeconds);
        if (row.course_id === null) {
          unattributed[row.activity] += value;
          continue;
        }
        const course = byCourse.get(row.course_id) ?? {
          courseId: row.course_id,
          name: row.course_name ?? "",
          role: row.course_role,
          seconds: emptySeconds(),
        };
        course.seconds[row.activity] += value;
        byCourse.set(row.course_id, course);
      }
      const total = (s: ActivitySeconds) =>
        Object.values(s).reduce((sum, v) => sum + v, 0);
      const courses = [...byCourse.values()].sort(
        (a, b) =>
          total(b.seconds) - total(a.seconds) ||
          a.name.localeCompare(b.name) ||
          a.courseId.localeCompare(b.courseId)
      );
      const routes = [...byRoute.entries()]
        .map(([route, s]) => ({ route, seconds: s }))
        .sort(
          (a, b) =>
            total(b.seconds) - total(a.seconds) ||
            (a.route ?? "").localeCompare(b.route ?? "")
        );
      const mostFirst = <T extends { readonly seconds: ActivitySeconds }>(
        rows: Iterable<T>,
        key: (row: T) => string
      ) =>
        [...rows].sort(
          (a, b) =>
            total(b.seconds) - total(a.seconds) || key(a).localeCompare(key(b))
        );
      const branches = mostFirst(
        byBranch.values(),
        (b) =>
          `${b.courseName ?? ""}\u0000${b.name ?? ""}\u0000${b.branchId ?? ""}`
      );
      const users = mostFirst(
        byUser.values(),
        (u) => `${u.name ?? ""}\u0000${u.userId ?? ""}`
      );
      return { seconds, courses, routes, branches, users, unattributed };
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
      current: { from: day.current_from, to: day.today, ...windowOf(true) },
      previous: {
        from: day.previous_from,
        to: day.previous_to,
        ...windowOf(false),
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
