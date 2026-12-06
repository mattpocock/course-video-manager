export type SectionForSetupInstructions = {
  lessons: Array<{
    id: string;
    title: string | null;
    path: string;
    videos: Array<{
      id: string;
      title: string;
      rev: number;
      setupInstructions?: string | null;
    }>;
  }>;
};

export type SectionSetupInstructionsVideo = {
  videoId: string;
  title: string;
  setupInstructions: string;
  rev: number;
};

export type SectionSetupInstructionsLesson = {
  lessonId: string;
  heading: string;
  videos: SectionSetupInstructionsVideo[];
};

export function buildSectionSetupInstructions(
  section: SectionForSetupInstructions
): SectionSetupInstructionsLesson[] {
  return section.lessons
    .map((lesson) => ({
      lessonId: lesson.id,
      heading: lesson.title || lesson.path,
      videos: lesson.videos.map((video) => ({
        videoId: video.id,
        title: video.title,
        setupInstructions: video.setupInstructions ?? "",
        rev: video.rev,
      })),
    }))
    .filter((lesson) => lesson.videos.length > 0);
}

export function setupInstructionsVideoIds(
  lessons: SectionSetupInstructionsLesson[]
): string[] {
  return lessons.flatMap((lesson) => lesson.videos.map((v) => v.videoId));
}

export function setupInstructionsPreview(text: string): string | null {
  const line = text
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .find((l) => l.length > 0);
  return line ?? null;
}
