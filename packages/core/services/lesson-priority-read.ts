import { eq } from "drizzle-orm";
import { learningGoals } from "../db/schema.js";
import { lessonPriority, type LessonPriority } from "../lib/lesson-priority.js";

export const goalPriorities = {
  columns: { priority: true },
  where: eq(learningGoals.archived, false),
} as const;

type LessonWithGoalPriorities = {
  readonly priority: number;
  readonly learningGoals: readonly { readonly priority: number }[];
};

export const withLessonPriority = <L extends LessonWithGoalPriorities>(
  lesson: L
): Omit<L, "learningGoals"> & LessonPriority => {
  const { learningGoals: _goalPriorities, ...rest } = lesson;
  return { ...rest, ...lessonPriority(lesson) };
};
