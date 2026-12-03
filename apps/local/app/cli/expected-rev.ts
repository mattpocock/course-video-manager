import { Options } from "@effect/cli";
import { Effect, Option } from "effect";
import type { ExpectedRev } from "@cvm/core/services/stale-write-guard.server";
import { parseError } from "./errors";

export const expectedRevOption = Options.integer("expected-rev").pipe(
  Options.withDescription(
    "The Rev you last read (the `rev` field of any get or write). The write " +
      "lands only if the row is still at that Rev; otherwise it exits 8 with " +
      "StaleWriteError and writes nothing. Without it the write is unchecked."
  ),
  Options.optional
);

export const expectedRevOf = (option: Option.Option<number>, entity: string) =>
  Effect.gen(function* () {
    if (Option.isNone(option)) return "unchecked" satisfies ExpectedRev;
    if (option.value < 0) {
      return yield* parseError(
        `--expected-rev must be 0 or more (got ${option.value})`,
        entity
      );
    }
    return option.value satisfies ExpectedRev;
  });
