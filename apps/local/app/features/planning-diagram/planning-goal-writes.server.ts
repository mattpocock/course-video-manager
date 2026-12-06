import { Effect } from "effect";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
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

const LESSON_CHANGED_ELSEWHERE: GoalWriteAnswer = {
  ok: false,
  refused: staleWriteMessage("Lesson"),
};

export const placeInCourse = Effect.fn("placeInCourse")(
  function* (courseId: string, of: { goalId: string }) {
    const goals = yield* LearningGoalOperationsService;
    const versions = yield* CommitOperationsService;
    const goal = yield* goals.getLearningGoalById(of.goalId);
    if (goal.repoVersionId === null) return "missing" as const;
    const version = yield* versions.getCourseVersionById(goal.repoVersionId);
    return version.repoId === courseId ? "here" : "elsewhere";
  },
  Effect.catchTag("NotFoundError", () => Effect.succeed("missing" as const))
);

const draftOf = (courseId: string) =>
  Effect.flatMap(CommitOperationsService, (versions) =>
    versions.getDraft(courseId)
  );

export const writePlanningGoal = Effect.fn("writePlanningGoal")(function* (
  courseId: string,
  write: GoalWrite
) {
  const goals = yield* LearningGoalOperationsService;
  const place = yield* placeInCourse(courseId, {
    goalId:
      write.type === "create" || write.type === "restore"
        ? write.goal.id
        : write.goalId,
  });
  if (place === "elsewhere") return CHANGED_ELSEWHERE;
  const draft = yield* draftOf(courseId);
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
        if (draft === undefined) return CHANGED_ELSEWHERE;
        yield* goals.createLearningGoal(
          draft.id,
          null,
          {
            title: write.goal.title,
            description: write.goal.description,
            priority: write.goal.priority,
          },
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
      case "set-description":
        if (!(yield* isLive(write.goalId))) return CHANGED_ELSEWHERE;
        yield* goals.updateLearningGoal(write.goalId, {
          description: write.description,
        });
        return MADE;
      case "delete":
        if (!(yield* isLive(write.goalId))) return MADE;
        yield* goals.deleteLearningGoal(write.goalId);
        return MADE;
      case "set-lesson":
        if (!(yield* isLive(write.goalId))) return CHANGED_ELSEWHERE;
        return yield* goals
          .setLearningGoalLesson(write.goalId, write.lessonId)
          .pipe(
            Effect.as(MADE),
            Effect.catchTag("NotFoundError", (error) =>
              Effect.succeed(
                error.type === "lesson"
                  ? LESSON_CHANGED_ELSEWHERE
                  : CHANGED_ELSEWHERE
              )
            )
          );
      case "restore": {
        if (draft === undefined) return CHANGED_ELSEWHERE;
        const restored = yield* goals.restoreLearningGoal({
          ...write.goal,
          repoVersionId: draft.id,
        });
        const answer: GoalWriteAnswer = {
          ok: true,
          refusedLoops: restored.refusedLoops,
        };
        return answer;
      }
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
