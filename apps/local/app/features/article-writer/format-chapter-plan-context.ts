export interface ChapterPlanContextItem {
  name: string;
  learningGoals: readonly string[];
}

export function formatChapterPlanContext(
  chapters: readonly ChapterPlanContextItem[]
): string {
  return chapters
    .map((chapter, i) =>
      [
        `${i + 1}. ${chapter.name}`,
        ...chapter.learningGoals.map((goal) => `   Serves: ${goal}`),
      ].join("\n")
    )
    .join("\n");
}
