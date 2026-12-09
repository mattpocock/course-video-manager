/**
 * Section Lint — the section-authoring quality bar, as code.
 *
 * Four checks over ONE Section's Learning Goals and the Chapters of its
 * Lessons' Videos. Pure and derived, never stored — the same category as
 * chapter-learning-goal-warnings.ts (whose predicates this reuses outright)
 * and video-warnings.ts.
 *
 * WHY THIS IS NOT `course readiness`. Readiness answers "what stands between
 * this Course and SHIPPING", course-scoped, over Lesson/Video fields that reach
 * published output. These are PLANNING-stage questions about one Section's
 * Goal-to-Chapter linkage — links Publish never emits. GLOSSARY.md is explicit
 * that the Chapter Warning and the Learning Goal Warning never block a
 * Publish: planning nags, not publish blockers. So this is a separate verb with
 * a separate output, and nothing here is bolted onto readiness.
 *
 * CONSEQUENTLY A FINDING IS NOT A FAILURE. `cvm section lint` reports findings
 * on STDOUT and exits 0, exactly as `course readiness` reports 266 lints and
 * exits 0. A non-zero exit would say "the command could not answer", which is
 * a different fact from "the Section has three unlinked Chapters".
 */

import {
  computeChapterGoalFlags,
  computeChapterWarnings,
  computeLearningGoalWarnings,
  sectionHasUnfilmedVideo,
  type ChapterGoalFlagKind,
} from "./chapter-learning-goal-warnings";

// ---------------------------------------------------------------------------
// Input — the Section's planning tree, already fetched and de-archived
// ---------------------------------------------------------------------------

export interface SectionLintChapter {
  readonly id: string;
  readonly title: string;
  readonly learningGoalIds: readonly string[];
}

export interface SectionLintVideo {
  readonly id: string;
  readonly title: string;
  readonly filmed: boolean;
  readonly chapters: readonly SectionLintChapter[];
}

export interface SectionLintLesson {
  readonly id: string;
  readonly title: string;
  readonly videos: readonly SectionLintVideo[];
}

export interface SectionLintInput {
  readonly sectionId: string;
  readonly sectionTitle: string;
  /**
   * The Section's goals, each with the active Chapters serving it anywhere in
   * the Course (not only in this Section).
   */
  readonly learningGoals: readonly {
    readonly id: string;
    readonly title: string;
    readonly chapterIds: readonly string[];
  }[];
  readonly courseLearningGoals: readonly {
    readonly id: string;
    readonly lessonId: string | null;
  }[];
  readonly lessons: readonly SectionLintLesson[];
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

/**
 * The checks, in report order. Doubles as the vocabulary of `failedChecks` —
 * an agent can branch on these names without parsing prose.
 */
export const SECTION_LINT_CHECKS = [
  "noLearningGoals",
  "orphanedLearningGoals",
  "unlinkedChapters",
  "flaggedChapterGoals",
] as const;

export type SectionLintCheck = (typeof SECTION_LINT_CHECKS)[number];

/**
 * A Learning Goal no Chapter in the Course serves (the Learning Goal Warning),
 * reported only while the Section has an unfilmed Video.
 */
export interface OrphanedLearningGoal {
  readonly id: string;
  readonly title: string;
}

export interface SectionLintChapterFinding {
  readonly id: string;
  readonly title: string;
  readonly videoId: string;
  readonly videoTitle: string;
  readonly lessonId: string;
  readonly lessonTitle: string;
}

export interface SectionLintChapterGoalFinding extends SectionLintChapterFinding {
  readonly learningGoalId: string;
  readonly kind: ChapterGoalFlagKind;
}

export interface SectionLintReport {
  readonly sectionId: string;
  readonly sectionTitle: string;
  readonly clean: boolean;
  readonly failedChecks: ReadonlyArray<SectionLintCheck>;
  readonly counts: Record<SectionLintCheck, number>;
  /** The Section has no Learning Goals at all — nothing for a Chapter to serve. */
  readonly noLearningGoals: boolean;
  readonly orphanedLearningGoals: ReadonlyArray<OrphanedLearningGoal>;
  readonly unlinkedChapters: ReadonlyArray<SectionLintChapterFinding>;
  readonly flaggedChapterGoals: ReadonlyArray<SectionLintChapterGoalFinding>;
}

// ---------------------------------------------------------------------------
// Compute
// ---------------------------------------------------------------------------

const flattenChapters = (lessons: SectionLintInput["lessons"]) =>
  lessons.flatMap((lesson) =>
    lesson.videos.flatMap((video) =>
      video.chapters.map((chapter) => ({
        chapter,
        filmed: video.filmed,
        finding: {
          id: chapter.id,
          title: chapter.title,
          videoId: video.id,
          videoTitle: video.title,
          lessonId: lesson.id,
          lessonTitle: lesson.title,
        },
      }))
    )
  );

export const computeSectionLint = (
  input: SectionLintInput
): SectionLintReport => {
  const courseGoalIds = new Set(
    input.courseLearningGoals.map((goal) => goal.id)
  );
  const chapters = flattenChapters(input.lessons).map((located) => ({
    ...located,
    chapter: {
      ...located.chapter,
      learningGoalIds: located.chapter.learningGoalIds.filter((id) =>
        courseGoalIds.has(id)
      ),
    },
  }));
  const hasUnfilmedVideo = sectionHasUnfilmedVideo(
    input.lessons.flatMap((lesson) => lesson.videos)
  );

  // ORPHANED LEARNING GOALS — the Learning Goal Warning, the same predicate
  // the course view uses, so the CLI and the UI never disagree.
  const orphanedLearningGoals = input.learningGoals
    .filter(
      (goal) =>
        computeLearningGoalWarnings({
          sectionHasUnfilmedVideo: hasUnfilmedVideo,
          servingChapterIds: goal.chapterIds,
        }).length > 0
    )
    .map((goal) => ({ id: goal.id, title: goal.title }));

  // UNLINKED CHAPTERS — the Chapter Warning.
  const unlinkedChapters = chapters
    .filter(
      ({ chapter, filmed }) =>
        computeChapterWarnings({
          videoFilmed: filmed,
          learningGoalIds: chapter.learningGoalIds,
        }).length > 0
    )
    .map(({ finding }) => finding);

  const flaggedChapterGoals = chapters.flatMap(({ chapter, finding }) =>
    computeChapterGoalFlags({
      videoLessonId: finding.lessonId,
      learningGoalIds: chapter.learningGoalIds,
      goals: input.courseLearningGoals,
    }).map((flag) => ({ ...finding, ...flag }))
  );

  const lists = {
    orphanedLearningGoals,
    unlinkedChapters,
    flaggedChapterGoals,
  };

  // NO LEARNING GOALS — the Section has none at all, so orphanedLearningGoals
  // can never fire.
  const noLearningGoals = input.learningGoals.length === 0;

  const failedChecks = SECTION_LINT_CHECKS.filter((check) =>
    check === "noLearningGoals" ? noLearningGoals : lists[check].length > 0
  );

  return {
    sectionId: input.sectionId,
    sectionTitle: input.sectionTitle,
    clean: failedChecks.length === 0,
    failedChecks,
    counts: {
      noLearningGoals: noLearningGoals ? 1 : 0,
      orphanedLearningGoals: orphanedLearningGoals.length,
      unlinkedChapters: unlinkedChapters.length,
      flaggedChapterGoals: flaggedChapterGoals.length,
    },
    noLearningGoals,
    ...lists,
  };
};
