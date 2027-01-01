import { Command, Options } from "@effect/cli";
import { Effect, Option } from "effect";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { detail, emitObject, parseError } from "@/cli/helpers";
import { entityIdArg } from "../entity-id";
import { toCommitJson } from "./commit";

export const COURSE_COMMIT_HELP = `Commit a Course's Draft: record it as a new, immutable Commit with a message (WRITE).

A COMMIT is an immutable snapshot of the Course's Sections, Lessons and
Videos (see 'cvm commit --help'). Committing copies the Draft's tree into a
new Commit and releases nothing: nothing is rendered, nothing goes to Dropbox,
and no learner sees it. To release, use 'cvm course publish'.

THE DRAFT STAYS PUT. Every Section, Lesson, Video, Clip and Chapter in the Draft
keeps its id and its Rev, and its archived rows stay archived in it, so an
open tab or a stored id goes on working. The Commit holds the copy, under new
ids, every Rev at 0, with the same lineageId as the Draft row it came from.
Its parent is the Course's previous Commit. The Draft's hasChanges goes back
to false, and the next write sets it again.

A COMMIT NEVER CHANGES. A write naming one of its rows is refused by the Draft
guard (NotDraftError). A cvm write given such an id goes to the Draft's
row of the same Lineage instead, with a note on stderr naming it.

ADDRESSING
  The positional argument is the COURSE id (find it via 'cvm course list').
  The Course's Draft is what gets Committed; you never pass its id.

OPTIONS
  --message <text>        Required, non-empty. Its first line is the
                          Commit's summary, which is unique among the
                          Course's Commits (a Published Commit's counts) and
                          is its publish name; any lines after it are the
                          rest of the message. Quote it, with $'...' for
                          newlines: --message $'v1.3.0\\n\\nSection 4 refilmed'.
  --branch <name>         Global. Commit that Branch's Draft instead of
                          main's: its head moves, main's does not.
  --name, --description   Retired: refused with a ParseError. Put both in
                          --message.

OUTPUT
  The new Commit as one pretty JSON object, in 'cvm commit get' fields:
  id, courseId, message, publishStatus ("none"), createdAt, madeBy (you: the
  User 'cvm whoami' prints), madeByBackfilled (false).

EXIT CODES
  0  Committed.
  2  NotFoundError: no such Course, or it has no Draft.
  3  ParseError: --message missing or blank, or a retired flag.
  3  BranchRefusedError: --branch names no open Branch of the Course.
  4  CommitNameTakenError: another Commit of the Course has that summary
     line. Nothing was written.
  10 NotAllowedError: not yours to Commit (main: Can Merge; a Branch: its
     owner, its Branch Editors, Admins).

EXAMPLES
  cvm course commit --message "before the big reorder" course_123
  cvm course commit --message $'v1.3.0\\n\\nSection 4 refilmed' course_123`;

const message = Options.text("message").pipe(
  Options.withDescription(
    "The Commit Message: its first line is the summary, unique within the Course."
  ),
  Options.withDefault("")
);
const retiredName = Options.text("name").pipe(Options.optional);
const retiredDescription = Options.text("description").pipe(Options.optional);

export const commitCmd = Command.make(
  "commit",
  {
    message,
    name: retiredName,
    description: retiredDescription,
    courseId: entityIdArg("course"),
  },
  ({ message, name, description, courseId }) =>
    Effect.gen(function* () {
      if (Option.isSome(name) || Option.isSome(description)) {
        return yield* parseError(
          "commit takes one --message now: --name and --description are retired. Put the summary on its first line and the rest below it",
          "course"
        );
      }
      if (message.trim().length === 0) {
        return yield* parseError(
          "commit needs a non-empty --message",
          "course"
        );
      }
      const { commit } = yield* Effect.flatMap(CommitOperationsService, (svc) =>
        svc.commitDraft({ courseId, message })
      );
      yield* emitObject(toCommitJson(commit));
    })
).pipe(Command.withDescription(detail(COURSE_COMMIT_HELP)));
