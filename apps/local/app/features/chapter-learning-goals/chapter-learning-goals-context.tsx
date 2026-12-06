import { createContext, useContext } from "react";
import type { ChapterWarning } from "@/services/chapter-learning-goal-warnings";
import type { ChapterLearningGoalOption } from "./chapter-learning-goals-picker";

export interface ChapterPlan {
  videoLessonId: string;
  learningGoals: readonly ChapterLearningGoalOption[];
  chapters: Readonly<
    Record<
      string,
      {
        learningGoalIds: readonly string[];
        warnings: readonly ChapterWarning[];
      }
    >
  >;
}

export const ChapterPlanContext = createContext<ChapterPlan | null>(null);

export const useChapterPlan = () => useContext(ChapterPlanContext);
