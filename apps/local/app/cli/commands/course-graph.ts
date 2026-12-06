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

const GRAPH_HELP = `Print a Course's whole Learning Goal graph, from its Draft, as one pretty
JSON object: every live Learning Goal and every Learning Goal Dependency
between them.

OUTPUT
  {
    courseId,
    goals:        [{ id, title, priority, sectionId, sectionTitle }, ...],
    dependencies: [{ dependentId, prerequisiteId }, ...]
  }
  'goals' are in the Course's goal order. A goal's sectionId and
  sectionTitle are its Lesson's Section's, and null for a goal with no
  Lesson. Each dependency says dependentId depends on prerequisiteId, which
  must be learned first. An archived Learning Goal is left out, and so is
  every dependency touching it.

ID-ONLY: pass the course id (find it via 'course list'). An unknown course,
or one with no Draft, exits 2. Edit the graph with 'cvm learning-goal depend'
and 'undepend'; read one goal's neighbours with 'cvm learning-goal deps'.

EXAMPLES
  cvm course graph <courseId>
  cvm course graph <courseId> | jq '.dependencies | length'`;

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
