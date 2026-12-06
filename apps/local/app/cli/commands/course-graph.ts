import { Command } from "@effect/cli";
import { Effect } from "effect";
import { entityIdArg } from "../entity-id";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { LearningGoalDependencyOperationsService } from "@/services/db-learning-goal-dependency-operations.server";
import {
  detail,
  emitObject,
  notFound,
  resolveDraftOrCommitId,
} from "@/cli/helpers";

const GRAPH_HELP = `Print a Course's whole plan, from its Draft, as one pretty JSON object: its
live Lessons, every live Learning Goal with its Lesson, and every Learning
Goal Dependency between them.

OUTPUT
  {
    courseId,
    lessons:      [{ id, title, sectionId, order }, ...],
    goals:        [{ id, title, priority, lessonId, sectionId, sectionTitle }, ...],
    dependencies: [{ dependentId, prerequisiteId }, ...]
  }
  'lessons' are in Section order, then Lesson order within a Section; an
  archived Lesson (or one in an archived Section) is left out. 'goals' are
  in the Course's goal order. A goal's lessonId is its Lesson, and null for
  a goal with no Lesson; its sectionId and sectionTitle are its Lesson's
  Section's, and null with no Lesson. Each dependency says dependentId
  depends on prerequisiteId, which must be learned first. An archived
  Learning Goal is left out, and so is every dependency touching it.

ID-ONLY: pass the course id (find it via 'course list'). Exits 0 with the
graph, and 2 for an unknown course or one with no Draft. Edit the graph with
'cvm learning-goal depend' and 'undepend', group goals into Lessons with
'cvm learning-goal set-lesson', and read one goal's neighbours with
'cvm learning-goal deps'.

EXAMPLES
  cvm course graph <courseId>
  cvm course graph <courseId> | jq '.dependencies | length'
  cvm course graph <courseId> | jq -c '.goals[] | select(.lessonId == null)'
  cvm course graph <courseId> | jq -r '.lessons[].title'`;

export const graphCmd = Command.make(
  "graph",
  { id: entityIdArg("course") },
  ({ id }) =>
    Effect.gen(function* () {
      const courses = yield* CourseOperationsService;
      yield* courses
        .getCourseById(id)
        .pipe(Effect.catchTag("NotFoundError", () => notFound("course", id)));
      const draftId = yield* resolveDraftOrCommitId({ courseId: id });
      const deps = yield* LearningGoalDependencyOperationsService;
      const graph = yield* deps.getVersionGraph(draftId);
      yield* emitObject({ courseId: id, ...graph });
    })
).pipe(Command.withDescription(detail(GRAPH_HELP)));
