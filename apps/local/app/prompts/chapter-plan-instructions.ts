export const getChapterPlanSection = (chapterPlan: string): string => {
  if (!chapterPlan.trim()) return "";

  return `\n\n## Chapter Plan\n\nThe following is the video's Chapters in order, each with the Learning Goals it was planned to serve. Use it to read the video's intended shape and what each part was meant to teach. It is not a source of content: the transcript is what was actually said, and a Chapter with nothing matching it in the transcript was cut:\n\n<chapter-plan>\n${chapterPlan}\n</chapter-plan>`;
};
