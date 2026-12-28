import type { DriftReport } from "@/packages/planning-diagram/drift";
import type {
  PlanningGoal,
  PlanningLesson,
} from "@/packages/planning-diagram/store";

export interface TrayLessonRow {
  lesson: PlanningLesson;
  placed: boolean;
  goals: PlanningGoal[];
}

export function trayLessons(
  sectionId: string,
  lessons: readonly PlanningLesson[],
  drift: Pick<DriftReport, "unplacedLessons" | "unplacedGoals">
): TrayLessonRow[] {
  const unplacedLessons = new Set(drift.unplacedLessons.map((l) => l.id));
  return lessons
    .filter((lesson) => lesson.sectionId === sectionId)
    .map((lesson) => ({
      lesson,
      placed: !unplacedLessons.has(lesson.id),
      goals: drift.unplacedGoals.filter((g) => g.lessonId === lesson.id),
    }));
}
