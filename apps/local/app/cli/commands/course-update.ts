import { Command, Options } from "@effect/cli";
import { Effect } from "effect";
import { COURSE_ROLES } from "@cvm/core/features/courses/course-role";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { detail, emitObject, notFound } from "@/cli/helpers";
import { entityIdArg } from "../entity-id";

export const COURSE_UPDATE_HELP = `Set a Course's Course Role (WRITE).

THE COURSE ROLE says what a Course's filming is for, so 'cvm footage stats'
can split finished minutes by it:
  revenue       It earns money: a paid course or cohort (a Revenue
                Deliverable). Counted as "paid".
  audience      It grows the audience: free material such as YouTube and
                newsletter Videos (an Audience Deliverable). Counted as "free".
  internal      Neither: pitches, demos, tests.
  unclassified  No role (stored as null). Every Course starts here, and none
                is ever guessed: its minutes are reported as "unclassified".
Passing --role unclassified clears a role back to null.

The role belongs to the Course, not its Draft or a Commit: it takes effect at
once, needs no Commit, and is never Published. Any Course can take one,
archived or not.

ADDRESSING
  The positional argument is the COURSE id (find it via 'cvm course list').
  Flags come before it.

OPTIONS
  --role <role>   Required: revenue | audience | internal | unclassified.

OUTPUT
  The updated Course as one pretty JSON object, in 'cvm course list' fields
  (id, name, slug, archived, memory, role, createdAt).

EXIT CODES
  0  Updated.
  2  NotFoundError: no such Course.
  3  --role missing, or not one of the four.

EXAMPLES
  cvm course update --role revenue <courseId>
  cvm course update --role unclassified <courseId>
  cvm course list | jq -r 'select(.role == null) | .name'`;

const role = Options.choice("role", [...COURSE_ROLES, "unclassified"]).pipe(
  Options.withDescription(
    "The Course Role: revenue, audience, internal, or unclassified to clear it."
  )
);

export const updateCmd = Command.make(
  "update",
  { role, courseId: entityIdArg("course") },
  ({ role, courseId }) =>
    Effect.gen(function* () {
      const svc = yield* CourseOperationsService;
      const updated = yield* svc
        .updateCourseRole({
          repoId: courseId,
          role: role === "unclassified" ? null : role,
        })
        .pipe(
          Effect.catchTag("NotFoundError", () => notFound("course", courseId))
        );
      yield* emitObject(updated);
    })
).pipe(Command.withDescription(detail(COURSE_UPDATE_HELP)));
