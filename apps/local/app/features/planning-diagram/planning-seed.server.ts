import { Effect } from "effect";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { LearningGoalDependencyOperationsService } from "@/services/db-learning-goal-dependency-operations.server";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import {
  isPlanningDocument,
  type SavedPlanningDocument,
} from "@/packages/planning-diagram/document-store";
import type { PlanningDraft } from "./planning-goal-database";
import type { VideosByLesson } from "./lesson-videos";
import type { PlanningSeed } from "@/packages/planning-diagram/store";
import type { SavedLayoutRow } from "@/packages/planning-diagram/diagram-layout-store";
import type { LayoutRow } from "@cvm/core/lib/diagram-layout";
import { BranchBarService } from "@cvm/core/services/branch-bar.server";
import { isMainParam } from "@/features/branch-bar/branch-param";

const toSavedLayout = (diagramLayout: readonly LayoutRow[]) =>
  diagramLayout.map((layoutRow): SavedLayoutRow => {
    if (layoutRow.kind === "bend")
      return {
        kind: "bend",
        lineageId: layoutRow.lineageId,
        dependentLineageId: layoutRow.dependentLineageId,
        look: layoutRow.look,
      };
    return layoutRow.kind === "section"
      ? {
          kind: "section",
          lineageId: layoutRow.lineageId,
          colour: layoutRow.colour,
        }
      : {
          kind: layoutRow.kind,
          lineageId: layoutRow.lineageId,
          x: layoutRow.x,
          y: layoutRow.y,
          w: layoutRow.w,
          h: layoutRow.h,
        };
  });

export const loadPlanningSeed = Effect.fn("loadPlanningSeed")(function* (
  courseId: string,
  branchParam: string | null = null
) {
  const courseOps = yield* CourseOperationsService;
  const goalOps = yield* LearningGoalOperationsService;
  const dependencyOps = yield* LearningGoalDependencyOperationsService;
  const diagramOps = yield* PlanningDiagramOperationsService;
  const readOnly = isMainParam(branchParam);
  const head = readOnly
    ? yield* Effect.flatMap(BranchBarService, (bars) =>
        bars.mainHeadId(courseId)
      )
    : null;
  const course = yield* courseOps.getCourseNavigationData(
    courseId,
    readOnly ? (head ?? "") : undefined
  );
  const draftVersion = course.versions[0];
  const draftSections = draftVersion?.sections ?? [];
  const sections = draftSections.map((section) => ({
    id: section.id,
    title: section.title,
    lineageId: section.lineageId,
  }));
  const draftLessons = draftSections.flatMap((section) => section.lessons);
  const lessons = draftLessons.map((lesson) => ({
    id: lesson.id,
    sectionId: lesson.sectionId,
    title: lesson.title,
    priority: lesson.priority,
    lineageId: lesson.lineageId,
  }));
  const videos: VideosByLesson = Object.fromEntries(
    draftLessons.map((lesson) => [
      lesson.id,
      lesson.videos.map((video) => ({ id: video.id, title: video.title })),
    ])
  );
  const draftGoals = draftVersion
    ? yield* goalOps.listLearningGoalsByVersionId(draftVersion.id)
    : [];
  const goalLineages = draftVersion
    ? yield* diagramOps.goalLineages(draftVersion.id)
    : {};
  const goals = draftGoals.map((goal) => ({
    id: goal.id,
    lineageId: goalLineages[goal.id] ?? goal.id,
    lessonId: goal.lessonId,
    sectionId: goal.sectionId,
    title: goal.title,
    description: goal.description,
    priority: goal.priority,
  }));
  const live = new Set(goals.map((goal) => goal.id));
  const graph = draftVersion
    ? yield* dependencyOps.getVersionGraph(draftVersion.id)
    : { dependencies: [] };
  const seed: PlanningSeed = {
    sections,
    lessons,
    goals,
    dependencies: graph.dependencies
      .filter((d) => live.has(d.prerequisiteId) && live.has(d.dependentId))
      .map((d) => ({
        prerequisiteId: d.prerequisiteId,
        dependentId: d.dependentId,
      }))
      .sort(
        (x, y) =>
          x.prerequisiteId.localeCompare(y.prerequisiteId) ||
          x.dependentId.localeCompare(y.dependentId)
      ),
  };
  const draft: PlanningDraft | null =
    draftVersion && !readOnly
      ? {
          id: draftVersion.id,
          maxSectionOrder: Math.max(0, ...draftSections.map((s) => s.order)),
          sectionRevs: Object.fromEntries(
            draftSections.map((s) => [s.id, s.rev])
          ),
          lessonRevs: Object.fromEntries(
            draftLessons.map((l) => [l.id, l.rev])
          ),
        }
      : null;
  const saved = yield* diagramOps.getPlanningDiagram(courseId);
  const diagram: SavedPlanningDocument = {
    document: isPlanningDocument(saved.document) ? saved.document : null,
    rev: saved.rev,
  };
  const diagramLayout = toSavedLayout(
    yield* diagramOps.listDiagramLayout(courseId)
  );
  return {
    branchParam,
    readOnly,
    course: { id: course.id, name: course.name },
    seed,
    videos,
    draft,
    diagram,
    diagramLayout,
  };
});
