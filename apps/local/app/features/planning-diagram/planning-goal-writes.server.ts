import { Effect } from "effect";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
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

export const placeInCourse = Effect.fn("placeInCourse")(
  function* (courseId: string, of: { goalId: string } | { sectionId: string }) {
    const goals = yield* LearningGoalOperationsService;
    const sections = yield* LessonSectionOperationsService;
    const sectionId =
      "sectionId" in of
        ? of.sectionId
        : yield* goals
            .getLearningGoalById(of.goalId)
            .pipe(Effect.map((goal) => goal.sectionId));
    if (sectionId === null) return "missing" as const;
    const section = yield* sections.getSectionWithHierarchyById(sectionId);
    return section.repoVersion.repoId === courseId ? "here" : "elsewhere";
  },
  Effect.catchTag("NotFoundError", () => Effect.succeed("missing" as const))
);

export const writePlanningGoal = Effect.fn("writePlanningGoal")(function* (
  courseId: string,
  write: GoalWrite
) {
  const goals = yield* LearningGoalOperationsService;
  const place = yield* placeInCourse(
    courseId,
    write.type === "create" || write.type === "restore"
      ? { sectionId: write.goal.sectionId }
      : { goalId: write.goalId }
  );
  if (place === "elsewhere") return CHANGED_ELSEWHERE;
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
      case "move":
        if (!(yield* isLive(write.goalId))) return CHANGED_ELSEWHERE;
        yield* goals.moveLearningGoalToSection(write.goalId, write.sectionId);
        return MADE;
      case "delete":
        if (!(yield* isLive(write.goalId))) return MADE;
        yield* goals.deleteLearningGoal(write.goalId);
        return MADE;
      case "restore": {
        const restored = yield* goals.restoreLearningGoal(write.goal);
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
