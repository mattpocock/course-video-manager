import { Command, Options } from "@effect/cli";
import { Effect, Option } from "effect";
import { LONDON_TIME_ZONE } from "@cvm/core/features/time/london-time";
import type { FootageRoleWindow } from "@cvm/core/services/db-footage-by-role.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { detail, emitObject, parseError } from "@/cli/helpers";

export const STATS_HELP = `Finished Minutes over the last N days and the N days before, split by
Course Role, as one JSON object.

  cvm footage stats --days <n> [--time-zone <IANA name>]

FINISHED MINUTES are counted exactly as the sidebar's footage stats count
them: only Clips the video editor filmed (Clip Origin 'video-editor'), live
(not archived, not an Effect Clip), on a standalone Video or a Video of a
Draft (a Commit's Clips are frozen copies); each stretch of Footage once,
dated by its earliest copy (the earlier of a Clip's creation and its
transcription). With --days 7 the current window is the sidebar's "7D".

WINDOWS are whole calendar days in the time zone, starting at local midnight:
'current' is today and the n-1 days before it, 'previous' the n days before
that. Each names its first and last day ('from', 'to', YYYY-MM-DD).

ROLES. Each minute counts toward one of:
  paid          a Video in a Lesson of a Course whose Course Role is revenue
  free          a Video in a Lesson of an audience Course, or any standalone
                Video (landscape, Short or stream)
  internal      a Video in a Lesson of an internal Course, or a Pitch's Video
  unclassified  a Video in a Lesson of a Course with no Course Role: set one
                with 'cvm course update --role'
A stretch of Footage on two Videos takes the role of its earliest copy.

OPTIONS
  --days <n>            Required: the window length, a whole number 1-366.
  --time-zone <name>    An IANA time zone (default: Europe/London, the
                        CVM's UK time, whatever this machine's zone is).

OUTPUT
  { days, timeZone,
    current:  { from, to, minutes: { paid, free, internal, unclassified } },
    previous: { from, to, minutes: { ... } } }
  Minutes are rounded to one decimal place.

Reads only the database, so unlike the other footage verbs it is NOT
local-only: it works from any box with a token.

EXIT CODES
  0  Printed.
  3  --days missing or out of range, or an unknown time zone.

EXAMPLES
  cvm footage stats --days 30
  cvm footage stats --days 7 --time-zone Europe/London
  cvm footage stats --days 30 | jq '.current.minutes.paid'`;

const MAX_DAYS = 366;

const days = Options.integer("days").pipe(
  Options.withDescription(`The window length in days, 1-${MAX_DAYS}.`)
);
const timeZone = Options.text("time-zone").pipe(
  Options.withDescription("An IANA time zone (default: Europe/London)."),
  Options.optional
);

const isKnownTimeZone = (name: string) => {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: name });
    return true;
  } catch {
    return false;
  }
};

const toMinutes = (seconds: number) => Math.round(seconds / 6) / 10;

const asMinutes = (window: FootageRoleWindow) => ({
  from: window.from,
  to: window.to,
  minutes: {
    paid: toMinutes(window.seconds.revenue),
    free: toMinutes(window.seconds.audience),
    internal: toMinutes(window.seconds.internal),
    unclassified: toMinutes(window.seconds.unclassified),
  },
});

export const statsCmd = Command.make(
  "stats",
  { days, timeZone },
  ({ days, timeZone }) =>
    Effect.gen(function* () {
      if (days < 1 || days > MAX_DAYS) {
        return yield* parseError(
          `--days must be a whole number from 1 to ${MAX_DAYS} (got ${days})`,
          "footage"
        );
      }
      const zone = Option.getOrElse(timeZone, () => LONDON_TIME_ZONE);
      if (!isKnownTimeZone(zone)) {
        return yield* parseError(
          `unknown time zone "${zone}": pass an IANA name such as Europe/London`,
          "footage"
        );
      }
      const svc = yield* CourseOperationsService;
      const stats = yield* svc.getFootageByRole({ days, timeZone: zone });
      yield* emitObject({
        days: stats.days,
        timeZone: stats.timeZone,
        current: asMinutes(stats.current),
        previous: asMinutes(stats.previous),
      });
    })
).pipe(Command.withDescription(detail(STATS_HELP)));
