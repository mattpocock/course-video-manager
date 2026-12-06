import { Command } from "@effect/cli";
import { Effect } from "effect";
import { entityIdArg } from "../entity-id";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { loadPlanningFlags } from "@/features/planning-diagram/planning-flags.server";
import {
  detail,
  emitNdjson,
  notFound,
  resolveDraftOrCommitId,
} from "@/cli/helpers";

export const VALIDATE_HELP = `Print every Planning Flag in a Course's Draft: what is wrong with its plan,
read from its Learning Goals, Lessons and Learning Goal Dependencies. Flags
are warnings; nothing is blocked.

OUTPUT
  NDJSON, one flag per line, each with a 'kind' and the ids involved. A clean
  Course prints nothing. The kinds:

  lesson-order    A goal whose prerequisite is taught in a later Lesson of
                  the same Section.
                  { kind, goalId, lessonId, prerequisiteId,
                    prerequisiteLessonId }
  section-order   A goal whose prerequisite is taught in a Lesson of a later
                  Section.
                  { kind, goalId, lessonId, sectionId, prerequisiteId,
                    prerequisiteLessonId, prerequisiteSectionId }
  lesson-dependency-mismatch
                  A Lesson whose stored Lesson Dependencies differ from the
                  ones its goals imply. Lesson A implies a dependency on
                  Lesson B when a goal in A has a prerequisite in B.
                  'missing' are implied but not stored; 'extra' are stored
                  but not implied. Both in Course order.
                  { kind, lessonId, missing: [lessonId], extra: [lessonId] }

  A goal with no Lesson raises nothing, and so does a prerequisite with no
  Lesson or in the same Lesson. Flags come in that kind order.

EXIT CODES
  0 whether or not it found flags: a flag is a finding, not a failure.
  2 for an unknown Course, or one with no Draft.

ID-ONLY: pass the course id (find it via 'course list'). Fix Lesson order with
'cvm lesson move', and the goal graph with 'cvm learning-goal depend' and
'undepend'.

EXAMPLES
  cvm course validate <courseId>
  cvm course validate <courseId> | jq -s 'group_by(.kind) | map({(.[0].kind): length}) | add'`;

export const validateCmd = Command.make(
  "validate",
  { id: entityIdArg("course") },
  ({ id }) =>
    Effect.gen(function* () {
      const courses = yield* CourseOperationsService;
      yield* courses
        .getCourseById(id)
        .pipe(Effect.catchTag("NotFoundError", () => notFound("course", id)));
      const draftId = yield* resolveDraftOrCommitId({ courseId: id });
      yield* emitNdjson(yield* loadPlanningFlags(draftId));
    })
).pipe(Command.withDescription(detail(VALIDATE_HELP)));
