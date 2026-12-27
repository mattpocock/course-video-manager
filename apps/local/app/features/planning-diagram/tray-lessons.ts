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
  drift: Pick<DriftReport, "unplacedLessons" | "unplacedGoals">,
  options: { everyLesson?: boolean } = {}
): TrayLessonRow[] {
  const unplacedLessons = new Set(drift.unplacedLessons.map((l) => l.id));
  return lessons
    .filter((lesson) => lesson.sectionId === sectionId)
    .flatMap((lesson) => {
      const placed = !unplacedLessons.has(lesson.id);
      const goals = drift.unplacedGoals.filter((g) => g.lessonId === lesson.id);
      return placed && goals.length === 0 && !options.everyLesson
        ? []
        : [{ lesson, placed, goals }];
    });
}
