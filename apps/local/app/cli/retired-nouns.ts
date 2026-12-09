import { Effect } from "effect";
import { parseError } from "./errors";

const RETIRED_NOUNS: Readonly<Record<string, string>> = {
  version:
    "'cvm version' is gone: a Course has one Draft and its Commits. Use 'cvm commit list --course <id>' for the Commits, 'cvm course tree <id>' for the Draft's Sections and Lessons, and --commit <id> on a read verb to read a Commit.",
};

export const retiredNounRefusal = (argv: ReadonlyArray<string>) => {
  const noun = argv[0];
  const pointer = noun === undefined ? undefined : RETIRED_NOUNS[noun];
  return pointer === undefined
    ? undefined
    : Effect.fail(parseError(pointer, noun));
};
