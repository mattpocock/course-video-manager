import { Effect } from "effect";
import { parseError } from "./errors";

const RETIRED_NOUNS: Readonly<Record<string, string>> = {
  "clip-mockup-chapter":
    "Clip Mockup Chapters are gone: a Clip Mockup now lives inside one of its Video's real Chapters (ADR 0065). Use 'cvm chapter' to add, rename, move or archive Chapters, 'cvm clip-mockup add --chapter <id>' to add Clip Mockups into one (a batch entry { \"chapter\": \"<title>\" } still opens a new one), and 'cvm clip-mockup move --chapter <id>' to move one there.",
};

export const retiredNounRefusal = (argv: ReadonlyArray<string>) => {
  const noun = argv[0];
  const pointer = noun === undefined ? undefined : RETIRED_NOUNS[noun];
  return pointer === undefined
    ? undefined
    : Effect.fail(parseError(pointer, noun));
};
