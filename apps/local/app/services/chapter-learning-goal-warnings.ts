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

export type ChapterGoalFlagKind = "noLesson" | "otherLesson";
export type ChapterGoalFlag = {
  learningGoalId: string;
  kind: ChapterGoalFlagKind;
};

export const CHAPTER_GOAL_FLAG_LABELS: Record<ChapterGoalFlagKind, string> = {
  noLesson: "In no Lesson",
  otherLesson: "In another Lesson",
};

export const computeChapterGoalFlags = (input: {
  videoLessonId: string | null;
  learningGoalIds: readonly string[];
  goals: readonly { id: string; lessonId: string | null }[];
}): ChapterGoalFlag[] => {
  const lessonOf = new Map(input.goals.map((g) => [g.id, g.lessonId]));
  return input.learningGoalIds.flatMap((learningGoalId): ChapterGoalFlag[] => {
    const lessonId = lessonOf.get(learningGoalId);
    if (lessonId === undefined) return [];
    if (lessonId === null) return [{ learningGoalId, kind: "noLesson" }];
    return lessonId === input.videoLessonId
      ? []
      : [{ learningGoalId, kind: "otherLesson" }];
  });
};

export const orderChapterGoalOptions = <T extends { lessonId: string | null }>(
  goals: readonly T[],
  videoLessonId: string | null
): T[] => [
  ...goals.filter((g) => g.lessonId !== null && g.lessonId === videoLessonId),
  ...goals.filter((g) => g.lessonId === null || g.lessonId !== videoLessonId),
];

export const toChapterGoalOption = (goal: {
  id: string;
  title: string;
  lessonId: string | null;
}) => ({ id: goal.id, title: goal.title, lessonId: goal.lessonId });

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
  courseLearningGoalIds: ReadonlySet<string>
) =>
  video.chapters.map((chapter) => {
    const learningGoalIds = chapter.learningGoalIds.filter((id) =>
      courseLearningGoalIds.has(id)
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
