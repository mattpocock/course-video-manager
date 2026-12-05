import { Effect } from "effect";
import { LearningGoalDependencyOperationsService } from "@/services/db-learning-goal-dependency-operations.server";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import { staleWriteMessage } from "@/services/stale-write-message";
import type {
  DependencyWrite,
  DependencyWriteAnswer,
} from "@/packages/planning-diagram/database-store";
import { placeInCourse } from "./planning-goal-writes.server";

const MADE: DependencyWriteAnswer = { ok: true };

const CHANGED_ELSEWHERE: DependencyWriteAnswer = {
  ok: false,
  refused: staleWriteMessage("Learning Goal"),
};

export const writePlanningDependency = Effect.fn("writePlanningDependency")(
  function* (courseId: string, write: DependencyWrite) {
    const goals = yield* LearningGoalOperationsService;
    const dependencies = yield* LearningGoalDependencyOperationsService;
    const { prerequisiteId, dependentId } = write.dependency;

    for (const goalId of [prerequisiteId, dependentId]) {
      if ((yield* placeInCourse(courseId, { goalId })) !== "here") {
        return CHANGED_ELSEWHERE;
      }
    }

    const edit = Effect.gen(function* () {
      if (write.type === "add-dependency") {
        yield* dependencies.addDependency(dependentId, prerequisiteId);
        return MADE;
      }
      for (const goalId of [prerequisiteId, dependentId]) {
        const goal = yield* goals.getLearningGoalById(goalId);
        if (goal.archived) return CHANGED_ELSEWHERE;
      }
      yield* dependencies.removeDependency(dependentId, prerequisiteId);
      return MADE;
    });

    return yield* edit.pipe(
      Effect.catchTags({
        NotFoundError: () => Effect.succeed(CHANGED_ELSEWHERE),
        LearningGoalArchivedError: () => Effect.succeed(CHANGED_ELSEWHERE),
        LearningGoalDependencyCrossVersionError: () =>
          Effect.succeed(CHANGED_ELSEWHERE),
        LearningGoalSelfDependencyError: (error) =>
          Effect.succeed<DependencyWriteAnswer>({
            ok: false,
            loop: [error.learningGoalId, error.learningGoalId],
          }),
        LearningGoalDependencyLoopError: (error) =>
          Effect.succeed<DependencyWriteAnswer>({
            ok: false,
            loop: error.loop,
          }),
        VersionNotDraftError: (error) =>
          Effect.succeed<DependencyWriteAnswer>({
            ok: false,
            refused: error.message,
          }),
      })
    );
  }
);
