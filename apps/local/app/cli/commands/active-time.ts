import { Command, Options } from "@effect/cli";
import { Effect, Option } from "effect";
import type {
  ActiveTimeWindow,
  ActivitySeconds,
} from "@cvm/core/services/db-active-time.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { detail, emitObject } from "@/cli/helpers";
import {
  statsDaysOption,
  statsTimeZoneOption,
  statsWindow,
  toMinutes,
} from "./stats-window";

export const ACTIVE_TIME_HELP = `ACTIVE TIME is the stretches Matt works in the CVM, each labelled with one
ACTIVITY, the ROUTE of the page in focus and, where that page was about one,
its Course and Video.
Read-only: 'cvm active-time stats' is its only verb.

  cvm active-time stats --days <n> [--time-zone <IANA name>] [--by course|route]

Only the spans, their Activity, their route and the ids of their Course and
Video are stored, never what was on screen: no title, and a route names the
page's params, never their ids ('/courses/:courseId'). There is no backfill:
UI time counts from the day it shipped, and routes from the day they did.`;

export const STATS_HELP = `Active Time over the last N days and the N days before, split by Activity,
as one JSON object; with --by course, split by Course too; with --by route,
split by the page's route.

  cvm active-time stats --days <n> [--time-zone <IANA name>] [--by course|route]

ACTIVE TIME is counted two ways:
  - while a CVM tab is visible and focused and Matt is interacting with it
    (a key, a click, a scroll, the pointer moving, or a Clip or Clip
    Mockup playing). The idle cut-off is strict: 2 minutes with no interaction ends
    the stretch at his last interaction, and the idle gap counts nothing.
    Leaving the tab or hiding it ends the stretch at once. The teleprompter
    and other popups never count.
  - every Recording Session (a Streamed one included), from start to stop,
    whatever has focus: filming. One whose stop was never heard counts to
    its last Clip's end; one still recording, to now; none counts beyond 12
    hours.
Overlapping stretches (two tabs, two machines, the editor during a Recording
Session) count each instant once, for the Activity with the highest
precedence: filming > diagramming > editing > video review > animatic
review > planning > other. So the Diagram Playground during a Recording Session is filming.

ACTIVITIES. Each minute counts toward one of:
  filming         a Recording Session; the video editor with Filming on;
                  the Streaming tab; AV Calibration
  diagramming     the Diagram Playground
  videoReview     the video editor (a Video's Edit tab) with Filming off;
                  with Filming on it is filming
  editing         older spans only: the video editor before the Filming
                  toggle. Nothing records it now
  animaticReview  older spans only: a Video's Animatic page, now gone.
                  Nothing records it now
  planning        a Course's page, its Sections, its Planning Diagram, its
                  archived Lessons; on older spans, Pitches
  other           everything else (the home page, Videos, Shorts, Storage,
                  Imported Footage, a Video's other tabs, Publish, Changelog,
                  API Tokens)
Idle is not an Activity: idle time is simply not Active Time.

WINDOWS are whole calendar days in the time zone, starting at local midnight,
exactly as 'cvm footage stats' counts them: 'current' is today and the n-1
days before it, 'previous' the n days before that. Each names its first and
last day ('from', 'to', YYYY-MM-DD). A stretch across midnight is split
between the two days.

COURSES. A stretch is tied to the Course its page was about: a Course's pages
name it; a Video's tabs and its Streaming tab name the Video, and the Video's
Course (through its Lesson) is used; a Recording Session takes its Video's
Course. A standalone or Pitch Video, the Diagram Playground (a Diagram
belongs to no Course) and every other page tie to none. Where two stretches
of the winning Activity overlap, the instant goes to the one with a Course.
A Course is the Course itself, the same across its Draft and Commits.

ROUTES. A stretch names the route of the page in focus: its path with each
id replaced by the param's name ('/courses/:courseId/sections/:sectionId',
'/videos/:videoId/edit', '/' for the home page). Moving to another route
starts a new stretch. A Recording Session, and every span from before routes
were recorded, has none (null). Where two stretches of the winning Activity
overlap, the instant goes to the one with a route.

OPTIONS
  --days <n>            Required: the window length, a whole number 1-366.
  --time-zone <name>    An IANA time zone (default: Europe/London, the
                        CVM's UK time, whatever this machine's zone is).
  --by course           Split each window by Course as well as Activity.
  --by route            Split each window by route as well as Activity.

OUTPUT
  { days, timeZone,
    current:  { from, to, minutes: { planning, videoReview, animaticReview,
                                     editing, diagramming, filming, other,
                                     total } },
    previous: { from, to, minutes: { ... } } }
  With --by course, each window instead holds:
    { from, to, minutes: { ...as above },
      courses: [ { courseId, name, role, minutes: { ...as above } } ],
      unattributed: { minutes: { ...as above } } }
  'courses' lists each Course with Active Time in the window, most first;
  'role' is its Course Role (revenue, audience, internal, or unclassified
  when it has none); 'unattributed' is the time tied to no Course.
  With --by route, each window instead holds:
    { from, to, minutes: { ...as above },
      routes: [ { route, minutes: { ...as above } } ] }
  'routes' lists each route with Active Time in the window, most first;
  'route' is null for time no route claims.
  Minutes are rounded to one decimal place. Each 'total' is all the Active
  Time it covers, rounded once.

Reads only the database, so it is NOT local-only: it works from any box with
a token.

EXIT CODES
  0  Printed.
  3  --days missing or out of range, or an unknown time zone.

EXAMPLES
  cvm active-time stats --days 7
  cvm active-time stats --days 30 --time-zone America/New_York
  cvm active-time stats --days 7 | jq '.current.minutes.planning'
  cvm active-time stats --days 30 --by course | jq '.current.courses[0]'
  cvm active-time stats --days 30 --by route | jq '.current.routes[:5]'`;

const minutesOf = (seconds: ActivitySeconds) => ({
  planning: toMinutes(seconds.planning),
  videoReview: toMinutes(seconds["video-review"]),
  animaticReview: toMinutes(seconds["animatic-review"]),
  editing: toMinutes(seconds.editing),
  diagramming: toMinutes(seconds.diagramming),
  filming: toMinutes(seconds.filming),
  other: toMinutes(seconds.other),
  total: toMinutes(
    Object.values(seconds).reduce((sum, value) => sum + value, 0)
  ),
});

const asMinutes = (window: ActiveTimeWindow) => ({
  from: window.from,
  to: window.to,
  minutes: minutesOf(window.seconds),
});

const asMinutesByCourse = (window: ActiveTimeWindow) => ({
  ...asMinutes(window),
  courses: window.courses.map((course) => ({
    courseId: course.courseId,
    name: course.name,
    role: course.role ?? "unclassified",
    minutes: minutesOf(course.seconds),
  })),
  unattributed: { minutes: minutesOf(window.unattributed) },
});

const asMinutesByRoute = (window: ActiveTimeWindow) => ({
  ...asMinutes(window),
  routes: window.routes.map((route) => ({
    route: route.route,
    minutes: minutesOf(route.seconds),
  })),
});

const SHAPES = {
  course: asMinutesByCourse,
  route: asMinutesByRoute,
} as const;

const byOption = Options.choice("by", ["course", "route"]).pipe(
  Options.withDescription("Split each window by Course, or by route, as well."),
  Options.optional
);

const statsCmd = Command.make(
  "stats",
  { days: statsDaysOption, timeZone: statsTimeZoneOption, by: byOption },
  (input) =>
    Effect.gen(function* () {
      const window = yield* statsWindow("active-time", input);
      const svc = yield* CourseOperationsService;
      const stats = yield* svc.getActiveTimeByActivity(window);
      const shape = Option.match(input.by, {
        onNone: () => asMinutes,
        onSome: (by) => SHAPES[by],
      });
      yield* emitObject({
        days: stats.days,
        timeZone: stats.timeZone,
        current: shape(stats.current),
        previous: shape(stats.previous),
      });
    })
).pipe(Command.withDescription(detail(STATS_HELP)));

export const activeTimeCommand = Command.make("active-time").pipe(
  Command.withDescription(detail(ACTIVE_TIME_HELP)),
  Command.withSubcommands([statsCmd])
);
