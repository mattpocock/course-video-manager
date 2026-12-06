export type ChapterWarningKind = "noLearningGoal";
export type ChapterWarning = { kind: ChapterWarningKind };

export type LearningGoalWarningKind = "unserved";
export type LearningGoalWarning = { kind: LearningGoalWarningKind };

export const CHAPTER_WARNING_LABELS: Record<ChapterWarningKind, string> = {
  noLearningGoal: "Serves no Learning Goal",
};

export const LEARNING_GOAL_WARNING_LABELS: Record<
  LearningGoalWarningKind,
  string
> = {
  unserved: "No Chapter serves this Learning Goal",
};

export const computeChapterWarnings = (input: {
  videoFilmed: boolean;
  learningGoalIds: readonly string[];
}): ChapterWarning[] =>
  !input.videoFilmed && input.learningGoalIds.length === 0
    ? [{ kind: "noLearningGoal" }]
    : [];

export const sectionHasUnfilmedVideo = (
  videos: readonly { filmed: boolean }[]
): boolean => videos.some((video) => !video.filmed);

export const computeLearningGoalWarnings = (input: {
  learningGoalId: string;
  sectionHasUnfilmedVideo: boolean;
  servers: readonly { learningGoalIds: readonly string[] }[];
}): LearningGoalWarning[] => {
  if (!input.sectionHasUnfilmedVideo) return [];
  const isServed = input.servers.some((server) =>
    server.learningGoalIds.includes(input.learningGoalId)
  );
  return isServed ? [] : [{ kind: "unserved" }];
};

export const planChapters = (
  video: {
    clips: readonly unknown[];
    chapters: readonly {
      id: string;
      name: string;
      learningGoalIds: readonly string[];
    }[];
  },
  sectionLearningGoalIds: ReadonlySet<string>
) =>
  video.chapters.map((chapter) => {
    const learningGoalIds = chapter.learningGoalIds.filter((id) =>
      sectionLearningGoalIds.has(id)
    );
    return {
      id: chapter.id,
      name: chapter.name,
      learningGoalIds,
      warnings: computeChapterWarnings({
        videoFilmed: video.clips.length > 0,
        learningGoalIds,
      }),
    };
  });
