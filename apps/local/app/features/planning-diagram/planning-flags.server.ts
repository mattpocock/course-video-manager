import { Effect } from "effect";
import { LearningGoalDependencyOperationsService } from "@/services/db-learning-goal-dependency-operations.server";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import {
  computeImpliedLessonDependencies,
  computePlanningFlags,
  type PlanningFlagsInput,
} from "@/packages/planning-diagram/flags";
import { planningGeometryFromDocument } from "./document-geometry";

export const loadPlanningFlagsInput = Effect.fn("loadPlanningFlagsInput")(
  function* (draftId: string) {
    const lessonSections = yield* LessonSectionOperationsService;
    const goalOps = yield* LearningGoalOperationsService;
    const dependencyOps = yield* LearningGoalDependencyOperationsService;

    const sections = yield* lessonSections.getSectionsByRepoVersionId(draftId);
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
    return { input, revs };
  }
);

export const loadPlanningFlags = Effect.fn("loadPlanningFlags")(function* (
  draftId: string
) {
  const { input } = yield* loadPlanningFlagsInput(draftId);
  return computePlanningFlags(input);
});

export const loadCoursePlanningFlags = Effect.fn("loadCoursePlanningFlags")(
  function* (courseId: string, draftId: string) {
    const diagrams = yield* PlanningDiagramOperationsService;
    const { input } = yield* loadPlanningFlagsInput(draftId);
    const { document } = yield* diagrams.getPlanningDiagram(courseId);
    return computePlanningFlags(input, planningGeometryFromDocument(document));
  }
);

export const syncLessonDependencies = Effect.fn("syncLessonDependencies")(
  function* (draftId: string) {
    const lessonSections = yield* LessonSectionOperationsService;
    const { input, revs } = yield* loadPlanningFlagsInput(draftId);
    const implied = computeImpliedLessonDependencies(input);
    const mismatched = computePlanningFlags(input).flatMap((flag) => {
      if (flag.kind !== "lesson-dependency-mismatch") return [];
      const rev = revs.get(flag.lessonId);
      return rev === undefined ? [] : [{ lessonId: flag.lessonId, rev }];
    });
    for (const { lessonId, rev } of mismatched) {
      yield* lessonSections.updateLesson(
        lessonId,
        { dependencies: implied.get(lessonId) ?? [] },
        rev
      );
    }
    return { updatedLessonIds: mismatched.map((m) => m.lessonId) };
  }
);
