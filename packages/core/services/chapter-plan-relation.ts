import { asc, eq } from "drizzle-orm";
import { chapters } from "../db/schema.js";

export const chapterPlanRelation = {
  columns: { id: true, order: true, archived: true, name: true },
  where: eq(chapters.archived, false),
  orderBy: asc(chapters.order),
  with: { chapterLearningGoals: { columns: { learningGoalId: true } } },
} as const;

export const flattenChapterLearningGoalIds = <
  T extends { chapterLearningGoals: { learningGoalId: string }[] },
>(
  chapter: T
) => {
  const { chapterLearningGoals: links, ...rest } = chapter;
  return { ...rest, learningGoalIds: links.map((l) => l.learningGoalId) };
};
