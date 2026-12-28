import { Args, Command, Options } from "@effect/cli";
import { detail, parseError } from "@/cli/helpers";

export const COURSE_REVERT_HELP = `Removed: use 'cvm commit revert <commitId>'.

The head-only Revert, which rewrote the Main Branch's Draft, is gone. A
Revert now undoes ANY Commit on main through a Branch and a Change Request:
'cvm commit revert <commitId>' (see 'cvm commit revert --help').

EXIT CODES
  3  Always: this verb writes nothing and points at 'cvm commit revert'.`;

const yes = Options.boolean("yes").pipe(Options.withDescription("Ignored."));
const ignored = (name: string) =>
  Options.text(name).pipe(
    Options.withDescription("Ignored."),
    Options.optional
  );

export const revertCmd = Command.make(
  "revert",
  {
    yes,
    commitId: ignored("commit"),
    name: ignored("name"),
    description: ignored("description"),
    courseId: Args.text({ name: "courseId" }).pipe(Args.optional),
  },
  () =>
    parseError(
      "'cvm course revert' is removed: a Revert now undoes any Commit through a Branch and a Change Request. Run 'cvm commit revert <commitId>' (ids from 'cvm commit list --course <courseId>').",
      "course"
    )
).pipe(Command.withDescription(detail(COURSE_REVERT_HELP)));
