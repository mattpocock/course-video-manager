import {
  lessonPriority,
  type LessonPriority,
} from "@cvm/core/lib/lesson-priority";
import type { PlanningState } from "./lib/types";
import { DEFAULT_PRIORITY } from "./store";

export const lessonPriorityIn = (
  state: PlanningState,
  lessonId: string
): LessonPriority | undefined => {
  const lesson = state.lessons.find((l) => l.id === lessonId);
  if (!lesson) return undefined;
  return lessonPriority({
    priority: lesson.priority ?? DEFAULT_PRIORITY,
    learningGoals: state.goals.filter((g) => g.lessonId === lessonId),
  });
};
