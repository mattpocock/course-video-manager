import { Effect } from "effect";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import { staleWriteMessage } from "@/services/stale-write-message";
import type {
  GoalWrite,
  GoalWriteAnswer,
} from "@/packages/planning-diagram/database-store";

const MADE: GoalWriteAnswer = { ok: true };

const CHANGED_ELSEWHERE: GoalWriteAnswer = {
  ok: false,
  refused: staleWriteMessage("Learning Goal"),
};

export const writePlanningGoal = Effect.fn("writePlanningGoal")(function* (
  write: GoalWrite
) {
  const goals = yield* LearningGoalOperationsService;
  const isLive = (goalId: string) =>
    goals.getLearningGoalById(goalId).pipe(
      Effect.map((goal) => !goal.archived),
      Effect.catchTag("NotFoundError", () => Effect.succeed(false))
    );
  const exists = (goalId: string) =>
    goals.getLearningGoalById(goalId).pipe(
      Effect.as(true),
      Effect.catchTag("NotFoundError", () => Effect.succeed(false))
    );

  const edit = Effect.gen(function* () {
    switch (write.type) {
      case "create": {
        if (yield* exists(write.goal.id)) return MADE;
        yield* goals.createLearningGoal(
          write.goal.sectionId,
          { title: write.goal.title, priority: write.goal.priority },
          null,
          { id: write.goal.id }
        );
        return MADE;
      }
      case "rename":
        if (!(yield* isLive(write.goalId))) return CHANGED_ELSEWHERE;
        yield* goals.updateLearningGoal(write.goalId, { title: write.title });
        return MADE;
      case "set-priority":
        if (!(yield* isLive(write.goalId))) return CHANGED_ELSEWHERE;
        yield* goals.updateLearningGoal(write.goalId, {
          priority: write.priority,
        });
        return MADE;
      case "move":
        if (!(yield* isLive(write.goalId))) return CHANGED_ELSEWHERE;
        yield* goals.moveLearningGoalToSection(write.goalId, write.sectionId);
        return MADE;
      case "delete":
        if (!(yield* isLive(write.goalId))) return MADE;
        yield* goals.deleteLearningGoal(write.goalId);
        return MADE;
      case "restore":
        yield* goals.restoreLearningGoal(write.goal);
        return MADE;
    }
  });

  return yield* edit.pipe(
    Effect.catchTags({
      NotFoundError: () => Effect.succeed(CHANGED_ELSEWHERE),
      VersionNotDraftError: (error) =>
        Effect.succeed<GoalWriteAnswer>({ ok: false, refused: error.message }),
    })
  );
});
