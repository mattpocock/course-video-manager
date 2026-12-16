import { Command, Options } from "@effect/cli";
import { Effect, Option } from "effect";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { detail, emitObject, parseError } from "@/cli/helpers";
import { entityIdArg } from "../entity-id";
import { toCommitJson } from "./commit";

export const COURSE_REVERT_HELP = `Revert the Main Branch's head Commit (WRITE, rewrites the Draft).

A REVERT is a new Commit that undoes one chosen Commit's changes and keeps
everything after it. For now only the HEAD Commit can be reverted, so the
Revert's content is a copy of the head's parent Commit. The Revert becomes the
new head, with Publish Status none: it releases nothing. To undo a release,
Revert, then 'cvm course publish <courseId> --commit <revertId>'. A Revert can
itself be reverted, which brings the reverted Commit's content back.

THE DRAFT IS REWRITTEN TO MATCH THE REVERT. Revert refuses while the Draft has
uncommitted changes, so what it rewrites is only what the head Commit changed:
  - a Section, Lesson or Video the head added is archived (restorable);
  - one the head archived is restored, with its old id;
  - one the head renamed, moved, reordered or edited goes back, keeping its id;
  - a Video whose Clips, Chapters, Animatic or Thumbnails the head
    changed gets those replaced by copies of the parent's, under NEW ids (its
    live ones are deleted, archived Clips included; its archived Chapters,
    Clip Mockups and Thumbnails stay). Every other Video keeps them all;
  - a Section whose Learning Goals the head changed gets the parent's, under
    new ids.
Every row it changes has its Rev bumped, so an editor still open on the old
content is refused with "changed elsewhere" (exit 8) rather than overwriting.

CONFIRMATION
  --yes is required. Without it nothing is written and the command exits 3.

ADDRESSING
  The positional argument is the COURSE id. --commit names the Commit you
  expect to revert; it must be the head (see 'cvm commit list').

OPTIONS
  --yes                   Required: confirms the Draft may be rewritten.
  --commit <commitId>     Optional: the head Commit's id. Refused if it is not
                          the head, so a stale id never reverts the wrong one.
  --name <name>           Optional; defaults to 'Revert "<head name>"'. Unique
                          among the Course's Commits.
  --description <text>    Optional; defaults to a line naming the reverted
                          Commit and its id.

OUTPUT
  The Revert as one pretty JSON object, in 'cvm commit get' fields:
  id, courseId, name, description, publishStatus ("none"), createdAt,
  madeBy (you: the User 'cvm whoami' prints), madeByBackfilled (false),
  plus revertedCommitId.

EXIT CODES
  0  Reverted.
  2  NotFoundError: no such Course, or it has no Draft.
  3  ParseError: --yes missing, or a blank --name.
  3  RevertRefusedError, with a reason. Nothing was written:
       not-head             --commit is not the head (reverting an older
                            Commit comes later);
       first-commit         the head is the Course's first Commit;
       no-commit            the Course has no Commit;
       uncommitted-changes  the Draft has changes: Commit them first;
       publish-in-progress  wait for it, or reconcile it.
  4  CommitNameTakenError: another Commit wears --name.

EXAMPLES
  cvm commit list --course course_123 | head -1
  cvm course revert --yes --commit commit_456 course_123`;

const yes = Options.boolean("yes").pipe(
  Options.withDescription("Confirm that the Draft may be rewritten.")
);
const commitId = Options.text("commit").pipe(
  Options.withDescription("The head Commit's id."),
  Options.optional
);
const name = Options.text("name").pipe(
  Options.withDescription("The Revert's name."),
  Options.optional
);
const description = Options.text("description").pipe(
  Options.withDescription("The Revert's description."),
  Options.optional
);

const trimmed = (value: Option.Option<string>) =>
  Option.getOrUndefined(Option.map(value, (v) => v.trim()));

export const revertCmd = Command.make(
  "revert",
  { yes, commitId, name, description, courseId: entityIdArg("course") },
  (args) =>
    Effect.gen(function* () {
      if (!args.yes) {
        return yield* parseError(
          "revert rewrites the Draft to match the head Commit's parent; pass --yes to confirm (see 'cvm course revert --help' for what it discards)",
          "course"
        );
      }
      const revertName = trimmed(args.name);
      if (revertName !== undefined && revertName.length === 0) {
        return yield* parseError("revert needs a non-empty --name", "course");
      }
      const { commit, reverted } = yield* Effect.flatMap(
        CommitOperationsService,
        (svc) =>
          svc.revertHeadCommit({
            courseId: args.courseId,
            commitId: trimmed(args.commitId),
            name: revertName,
            description: trimmed(args.description),
          })
      );
      yield* emitObject({
        ...toCommitJson(commit),
        revertedCommitId: reverted.id,
      });
    })
).pipe(Command.withDescription(detail(COURSE_REVERT_HELP)));
