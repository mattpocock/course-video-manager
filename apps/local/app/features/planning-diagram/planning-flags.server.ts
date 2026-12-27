import { Effect } from "effect";
import { LearningGoalDependencyOperationsService } from "@/services/db-learning-goal-dependency-operations.server";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import {
  computePlanningFlags,
  type PlanningFlagsInput,
} from "@/packages/planning-diagram/flags";
import { planningGeometryFromDocument } from "./document-geometry";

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
      })),
      goals: goals.map((g) => ({ id: g.id, lessonId: g.lessonId })),
      dependencies: graph.dependencies.map((d) => ({
        dependentId: d.dependentId,
        prerequisiteId: d.prerequisiteId,
      })),
    };
    const revs = new Map(lessonRows.flat().map((l) => [l.id, l.rev]));
    return { input, revs };
  }
);

export const loadCoursePlanningFlags = Effect.fn("loadCoursePlanningFlags")(
  function* (courseId: string, draftId: string) {
    const diagrams = yield* PlanningDiagramOperationsService;
    const { input } = yield* loadPlanningFlagsInput(draftId);
    const { document } = yield* diagrams.getPlanningDiagram(courseId);
    return computePlanningFlags(input, planningGeometryFromDocument(document));
  }
);
