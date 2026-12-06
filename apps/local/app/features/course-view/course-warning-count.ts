/**
 * The fields the count reads — a structural subset of `Section`, so a test can
 * build one warning-bearing Section without the whole loader tree.
 */
type WarningBearingSection = {
  lessons: readonly {
    readonly lessonWarnings?: readonly unknown[];
    readonly videos: readonly { readonly warnings: readonly unknown[] }[];
  }[];
};

/**
 * Every authoring warning the course view's tree carries: the lesson-level
 * ones, and the video-level ones the Autofill does not own (see
 * `authoringVideoWarnings`). Beat and Learning Goal Warnings are not among
 * them: Beats are deprecated (#2891), and only `cvm section lint` reports
 * those.
 *
 * Counted whatever the Course View Display Settings currently hide — a
 * collapsed Section hides a triangle without making the work go away.
 *
 * This badge deliberately reads LOWER than the publish page's blocker count:
 * the missing description and the missing Chapters are still blocking there,
 * they are just no longer Matt's work (ADR 0024).
 */
export function countCourseWarnings(
  sections: readonly WarningBearingSection[]
): number {
  let count = 0;
  for (const section of sections) {
    for (const lesson of section.lessons) {
      count += lesson.lessonWarnings?.length ?? 0;
      for (const video of lesson.videos) {
        count += video.warnings.length;
      }
    }
  }
  return count;
}
