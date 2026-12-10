import { Options } from "@effect/cli";
import { Effect, Option } from "effect";
import { LONDON_TIME_ZONE } from "@cvm/core/features/time/london-time";
import { parseError } from "@/cli/helpers";

const MAX_DAYS = 366;

export const statsDaysOption = Options.integer("days").pipe(
  Options.withDescription(`The window length in days, 1-${MAX_DAYS}.`)
);

export const statsTimeZoneOption = Options.text("time-zone").pipe(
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

export const statsWindow = (
  noun: string,
  input: { readonly days: number; readonly timeZone: Option.Option<string> }
) =>
  Effect.gen(function* () {
    if (input.days < 1 || input.days > MAX_DAYS) {
      return yield* parseError(
        `--days must be a whole number from 1 to ${MAX_DAYS} (got ${input.days})`,
        noun
      );
    }
    const timeZone = Option.getOrElse(input.timeZone, () => LONDON_TIME_ZONE);
    if (!isKnownTimeZone(timeZone)) {
      return yield* parseError(
        `unknown time zone "${timeZone}": pass an IANA name such as Europe/London`,
        noun
      );
    }
    return { days: input.days, timeZone };
  });

export const toMinutes = (seconds: number) => Math.round(seconds / 6) / 10;
