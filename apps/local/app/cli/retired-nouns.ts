import { Effect } from "effect";
import { parseError } from "./errors";

const RETIRED_NOUNS: Readonly<Record<string, string>> = {
  beat: "Beats are gone: a Video is planned as its real Chapters (ADR 0065). Use 'cvm chapter add/update/move/delete' to plan them, 'cvm chapter link-goal'/'unlink-goal' for the Learning Goals each one serves, and 'cvm clip-mockup-comment add --chapter <id>' for a note on one.",
  "clip-mockup-chapter":
    "Clip Mockup Chapters are gone: a Clip Mockup now lives inside one of its Video's real Chapters (ADR 0065). Use 'cvm chapter' to add, rename, move or archive Chapters, 'cvm clip-mockup add --chapter <id>' to add Clip Mockups into one (a batch entry { \"chapter\": \"<title>\" } still opens a new one), and 'cvm clip-mockup move --chapter <id>' to move one there.",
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
