import { Effect } from "effect";
import { LearningGoalDependencyOperationsService } from "@/services/db-learning-goal-dependency-operations.server";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import {
  computePlanningFlags,
  planLessonDependencySync,
  type PlanningFlagsInput,
} from "@/packages/planning-diagram/flags";
import { planningGeometryFromPlacements } from "./placement-geometry";

export const loadPlanningFlagsInput = Effect.fn("loadPlanningFlagsInput")(
  function* (draftId: string) {
    const lessonSections = yield* LessonSectionOperationsService;
    const goalOps = yield* LearningGoalOperationsService;
    const dependencyOps = yield* LearningGoalDependencyOperationsService;

    const sections =
      yield* lessonSections.getSectionsByDraftOrCommitId(draftId);
    const lessonRows = yield* Effect.forEach(sections, (section) =>
      lessonSections.getLessonsBySectionId(section.id)
    );
    const goals = yield* goalOps.listLearningGoalsByVersionId(draftId);
    const graph = yield* dependencyOps.getVersionGraph(draftId);

    const input: PlanningFlagsInput = {
      sections: sections.map((s) => ({ id: s.id })),
      lessons: lessonRows.flat().map((l) => ({
        id: l.id,
        sectionId: l.sectionId,
        order: l.order,
        dependencies: l.dependencies ?? [],
      })),
      goals: goals.map((g) => ({ id: g.id, lessonId: g.lessonId })),
      dependencies: graph.dependencies.map((d) => ({
        dependentId: d.dependentId,
        prerequisiteId: d.prerequisiteId,
      })),
    };
    const revs = new Map(lessonRows.flat().map((l) => [l.id, l.rev]));
    const lessons = lessonRows
      .flat()
      .map((l) => ({ id: l.id, lineageId: l.lineageId }));
    return { input, revs, goals, lessons };
  }
);

export const loadCoursePlanningFlags = Effect.fn("loadCoursePlanningFlags")(
  function* (courseId: string, draftId: string) {
    const diagrams = yield* PlanningDiagramOperationsService;
    const { input, goals, lessons } = yield* loadPlanningFlagsInput(draftId);
    const placements = yield* diagrams.listPlacements(courseId);
    const placedGoals = yield* Effect.forEach(goals, (goal) =>
      diagrams.getPlacement(courseId, "goal", goal.id).pipe(
        Effect.map((placed) => [
          { id: goal.id, lineageId: placed.lineageId, lessonId: goal.lessonId },
        ]),
        Effect.catchTag("NotFoundError", () => Effect.succeed([]))
      )
    );
    const rows = { lessons, goals: placedGoals.flat() };
    return computePlanningFlags(
      input,
      planningGeometryFromPlacements(placements, rows)
    );
  }
);

export const syncLessonDependencies = Effect.fn("syncLessonDependencies")(
  function* (draftId: string) {
    const lessonSections = yield* LessonSectionOperationsService;
    const { input, revs } = yield* loadPlanningFlagsInput(draftId);
    const changes = planLessonDependencySync(input).flatMap((change) => {
      const rev = revs.get(change.lessonId);
      return rev === undefined ? [] : [{ ...change, rev }];
    });
    for (const { lessonId, dependencies, rev } of changes) {
      yield* lessonSections.updateLesson(lessonId, { dependencies }, rev);
    }
    return { updatedLessonIds: changes.map((c) => c.lessonId) };
  }
);
