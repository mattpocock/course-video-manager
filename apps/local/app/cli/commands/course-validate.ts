import { Command } from "@effect/cli";
import { Effect } from "effect";
import { entityIdArg } from "../entity-id";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { loadCoursePlanningFlags } from "@/features/planning-diagram/planning-flags.server";
import {
  detail,
  emitNdjson,
  notFound,
  resolveDraftOrCommitId,
} from "@/cli/helpers";

export const VALIDATE_HELP = `Print every Planning Flag in a Course's Draft: what is wrong with its plan,
read from its Learning Goals, Lessons and Learning Goal Dependencies, and
from where their boxes sit on the Course's Planning Diagram. Flags are
warnings; nothing is blocked.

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
                  but not implied. Both in Course order. A Lesson that
                  holds no goal raises none.
                  { kind, lessonId, missing: [lessonId], extra: [lessonId] }

  A goal with no Lesson raises nothing, and so does a prerequisite with no
  Lesson or in the same Lesson.

  The Ambiguity Flags come from the Planning Diagram as last saved: a goal
  box's centre, and each Lesson box. Goals and Lessons with no box raise
  none of them.

  goal-in-two-lessons
                  A goal box whose centre is inside two Lesson boxes. The
                  goal keeps the Lesson it had.
                  { kind, goalId, lessonIds: [lessonId] }
  overlapping-lessons
                  Two Lesson boxes that overlap (touching isn't).
                  { kind, lessonIds: [lessonId, lessonId] }
  goal-in-other-lesson
                  A goal box inside one Lesson box that isn't its Lesson's.
                  { kind, goalId, lessonId }
  goal-outside-own-lesson
                  A goal box outside its own Lesson's box, as after
                  'learning-goal set-lesson'. The canvas's Ctrl+K "Move goals
                  into their Lessons" moves the boxes.
                  { kind, goalId, lessonId }

  Flags come in that kind order.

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
      yield* emitNdjson(yield* loadCoursePlanningFlags(id, draftId));
    })
).pipe(Command.withDescription(detail(VALIDATE_HELP)));
