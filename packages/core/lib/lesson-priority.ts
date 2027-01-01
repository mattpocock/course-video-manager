export type LessonPriority = {
  readonly priority: number;
  readonly priorityFromGoals: boolean;
};

const mostImportant = (priorities: readonly number[]) =>
  Math.min(...priorities);

export const lessonPriority = (lesson: {
  readonly priority: number;
  readonly learningGoals: readonly { readonly priority: number }[];
}): LessonPriority =>
  lesson.learningGoals.length === 0
    ? { priority: lesson.priority, priorityFromGoals: false }
    : {
        priority: mostImportant(lesson.learningGoals.map((g) => g.priority)),
        priorityFromGoals: true,
      };
