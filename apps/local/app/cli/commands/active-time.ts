import { Command } from "@effect/cli";
import { Effect } from "effect";
import type { ActiveTimeWindow } from "@cvm/core/services/db-active-time.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { detail, emitObject } from "@/cli/helpers";
import {
  statsDaysOption,
  statsTimeZoneOption,
  statsWindow,
  toMinutes,
} from "./stats-window";

export const ACTIVE_TIME_HELP = `ACTIVE TIME is the stretches Matt works in the CVM, each labelled with one
ACTIVITY. Read-only: 'cvm active-time stats' is its only verb.

  cvm active-time stats --days <n> [--time-zone <IANA name>]

Only the spans and their Activity are stored, never what was on screen: no
Course, Video or Lesson, no title, no path. There is no backfill: UI time
counts from the day it shipped.`;

export const STATS_HELP = `Active Time over the last N days and the N days before, split by Activity,
as one JSON object.

  cvm active-time stats --days <n> [--time-zone <IANA name>]

ACTIVE TIME is counted two ways:
  - while a CVM tab is visible and focused and Matt is interacting with it
    (a key, a click, a scroll, the pointer moving, or an Animatic or Clip
    playing). The idle cut-off is strict: 2 minutes with no interaction ends
    the stretch at his last interaction, and the idle gap counts nothing.
    Leaving the tab or hiding it ends the stretch at once. The teleprompter
    and other popups never count.
  - every Recording Session (a Streamed one included), from start to stop,
    whatever has focus: filming. One whose stop was never heard counts to
    its last Clip's end; one still recording, to now; none counts beyond 12
    hours.
Overlapping stretches (two tabs, two machines, the editor during a Recording
Session) count each instant once, for the Activity with the highest
precedence: filming > editing > animatic review > planning > other.

ACTIVITIES. Each minute counts toward one of:
  filming         a Recording Session; the Streaming tab; AV Calibration
  editing         the video editor (a Video's Edit tab)
  animaticReview  a Video's Animatic tab
  planning        a Course's page, its Sections, its Planning Diagram, its
                  archived Lessons; Pitches
  other           everything else (the home page, Videos, Shorts, Storage,
                  Imported Footage, a Video's other tabs, Publish, Changelog,
                  the Diagram Playground, API Tokens)
Idle is not an Activity: idle time is simply not Active Time.

WINDOWS are whole calendar days in the time zone, starting at local midnight,
exactly as 'cvm footage stats' counts them: 'current' is today and the n-1
days before it, 'previous' the n days before that. Each names its first and
last day ('from', 'to', YYYY-MM-DD). A stretch across midnight is split
between the two days.

OPTIONS
  --days <n>            Required: the window length, a whole number 1-366.
  --time-zone <name>    An IANA time zone (default: Europe/London, the
                        CVM's UK time, whatever this machine's zone is).

OUTPUT
  { days, timeZone,
    current:  { from, to, minutes: { planning, animaticReview, editing,
                                     filming, other, total } },
    previous: { from, to, minutes: { ... } } }
  Minutes are rounded to one decimal place. 'total' is all Active Time in
  the window, rounded once.

Reads only the database, so it is NOT local-only: it works from any box with
a token.

EXIT CODES
  0  Printed.
  3  --days missing or out of range, or an unknown time zone.

EXAMPLES
  cvm active-time stats --days 7
  cvm active-time stats --days 30 --time-zone America/New_York
  cvm active-time stats --days 7 | jq '.current.minutes.planning'`;

const asMinutes = (window: ActiveTimeWindow) => {
  const { seconds } = window;
  return {
    from: window.from,
    to: window.to,
    minutes: {
      planning: toMinutes(seconds.planning),
      animaticReview: toMinutes(seconds["animatic-review"]),
      editing: toMinutes(seconds.editing),
      filming: toMinutes(seconds.filming),
      other: toMinutes(seconds.other),
      total: toMinutes(
        Object.values(seconds).reduce((sum, value) => sum + value, 0)
      ),
    },
  };
};

const statsCmd = Command.make(
  "stats",
  { days: statsDaysOption, timeZone: statsTimeZoneOption },
  (input) =>
    Effect.gen(function* () {
      const window = yield* statsWindow("active-time", input);
      const svc = yield* CourseOperationsService;
      const stats = yield* svc.getActiveTimeByActivity(window);
      yield* emitObject({
        days: stats.days,
        timeZone: stats.timeZone,
        current: asMinutes(stats.current),
        previous: asMinutes(stats.previous),
      });
    })
).pipe(Command.withDescription(detail(STATS_HELP)));

export const activeTimeCommand = Command.make("active-time").pipe(
  Command.withDescription(detail(ACTIVE_TIME_HELP)),
  Command.withSubcommands([statsCmd])
);
