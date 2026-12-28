import { Command, Options } from "@effect/cli";
import { Effect } from "effect";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { detail, emitObject, notFound } from "@/cli/helpers";
import { entityIdArg } from "../entity-id";

export const COURSE_SET_HELP = `Set a Course's own settings (WRITE, Admin only, as a Person).

AGENTS MAY MERGE CHANGE REQUESTS (--agents-may-merge on|off), off for every
Course until an Admin turns it on:
  off  No Agent merges a Change Request or publishes on this Course, whatever
       its owner's Rights: an Agent opens a Change Request and a Person with
       Can Merge merges it.
  on   An Agent whose owner holds Can Merge may merge, and must pass
       'cvm change-request merge --approval-note <text>' saying where the
       approval was given (a board message, say); the note is kept on the
       merge's Edit. An Agent whose owner holds Can Publish may publish.

The setting belongs to the Course, not its Draft or a Commit: it takes effect
at once and is recorded in the Edit Log. An Agent may not set it, even an
Admin's.

ADDRESSING
  The positional argument is the COURSE id (find it via 'cvm course list').
  Flags come before it.

OUTPUT
  The updated Course as one pretty JSON object, with agentsMayMerge.

EXIT CODES
  0   Set.
  2   NotFoundError: no such Course.
  3   --agents-may-merge missing, or not on or off.
  10  NotAllowedError: not an Admin, or an Agent.

EXAMPLES
  cvm course set --agents-may-merge on <courseId>
  cvm course set --agents-may-merge off <courseId>`;

const agentsMayMerge = Options.choice("agents-may-merge", ["on", "off"]).pipe(
  Options.withDescription(
    "Whether this Course's Agents may merge Change Requests and publish: on or off."
  )
);

export const setCmd = Command.make(
  "set",
  { agentsMayMerge, courseId: entityIdArg("course") },
  ({ agentsMayMerge, courseId }) =>
    Effect.gen(function* () {
      const svc = yield* CourseOperationsService;
      const updated = yield* svc
        .setCourseSettings({
          repoId: courseId,
          agentsMayMerge: agentsMayMerge === "on",
        })
        .pipe(
          Effect.catchTag("NotFoundError", () => notFound("course", courseId))
        );
      yield* emitObject(updated);
    })
).pipe(Command.withDescription(detail(COURSE_SET_HELP)));
