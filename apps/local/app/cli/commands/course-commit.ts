import { Command, Options } from "@effect/cli";
import { Effect } from "effect";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { detail, emitObject, parseError } from "@/cli/helpers";
import { entityIdArg } from "../entity-id";
import { toCommitJson } from "./commit";

export const COURSE_COMMIT_HELP = `Commit a Course's Draft: record it as a new, immutable, named Commit (WRITE).

A COMMIT is an immutable, named snapshot of the Course's Sections, Lessons and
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
  --name <name>           Required, non-empty. Unique among the Course's
                          Commits (a Published Commit's name counts).
  --description <text>    Optional; defaults to "".
  --branch <name>         Global. Commit that Branch's Draft instead of
                          main's: its head moves, main's does not.

OUTPUT
  The new Commit as one pretty JSON object, in 'cvm commit get' fields:
  id, courseId, name, description, publishStatus ("none"), createdAt,
  madeBy (you: the User 'cvm whoami' prints), madeByBackfilled (false).

EXIT CODES
  0  Committed.
  2  NotFoundError: no such Course, or it has no Draft.
  3  ParseError: --name missing or blank.
  3  BranchRefusedError: --branch names no open Branch of the Course.
  4  CommitNameTakenError: another Commit of the Course wears that name.
     Nothing was written.
  10 NotAllowedError: not yours to Commit (main: Can Merge; a Branch: its
     owner, its Branch Editors, Admins).

EXAMPLES
  cvm course commit --name "before the big reorder" course_123
  cvm course commit --name v1.3.0 --description "Section 4 refilmed" course_123`;

const name = Options.text("name").pipe(
  Options.withDescription("The Commit's name, unique within the Course.")
);
const description = Options.text("description").pipe(
  Options.withDescription("What the Commit records."),
  Options.withDefault("")
);

export const commitCmd = Command.make(
  "commit",
  { name, description, courseId: entityIdArg("course") },
  ({ name, description, courseId }) =>
    Effect.gen(function* () {
      const trimmedName = name.trim();
      if (trimmedName.length === 0) {
        return yield* parseError("commit needs a non-empty --name", "course");
      }
      const { commit } = yield* Effect.flatMap(CommitOperationsService, (svc) =>
        svc.commitDraft({
          courseId,
          name: trimmedName,
          description: description.trim(),
        })
      );
      yield* emitObject(toCommitJson(commit));
    })
).pipe(Command.withDescription(detail(COURSE_COMMIT_HELP)));
