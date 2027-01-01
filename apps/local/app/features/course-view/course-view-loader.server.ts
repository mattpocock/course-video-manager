import { Effect } from "effect";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import type { DraftOrCommitRow } from "@cvm/core/services/commit";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import {
  loadExportStatusMap,
  loadLessonFsMaps,
  toSlimVideo,
} from "@/services/course-loader-fs";
import {
  computeLessonWarnings,
  findCourseQuizIdCollisions,
} from "@/services/lesson-warnings";
import { toExportClips } from "@/services/export-hash";
import {
  computeLearningGoalWarnings,
  planChapters,
  sectionHasUnfilmedVideo,
  toChapterGoalOption,
} from "@/services/chapter-learning-goal-warnings";
import { runtimeLive } from "@/services/layer.server";
import { BranchBarService } from "@cvm/core/services/branch-bar.server";
import { isMainParam } from "@/features/branch-bar/branch-param";
import {
  toTranscriptItems,
  formatProseTranscript,
} from "@/lib/transcript-builder";

const isEditable = (
  onMain: boolean,
  version: DraftOrCommitRow | undefined
): boolean => !onMain && version?.commitState === "draft";

const versionOnBranch = (
  courseId: string,
  branchParam: string | null,
  picked: string | null
) =>
  Effect.gen(function* () {
    const onMain = isMainParam(branchParam);
    const mainHead = onMain
      ? yield* Effect.flatMap(BranchBarService, (bars) =>
          bars.mainHeadId(courseId)
        )
      : null;
    return {
      onMain,
      noHead: onMain && mainHead === null && !picked,
      selectedVersionId: picked ?? mainHead,
    };
  });

/**
 * The shared course-view loader Effect, used by both the full course page and
 * the Section Workbench. Resolves the selected version, builds the slim
 * section→lesson→video tree, and kicks
 * off the deferred filesystem/git/transcript work.
 *
 * The Section Workbench wraps this and narrows `selectedCourse.sections` to a
 * single section — see `_app.courses.$courseId.sections.$sectionId.tsx`.
 */
export function courseViewEffect(input: {
  courseId: string;
  selectedVersionId: string | null;
  viewMode: "expanded" | "compact";
  branchParam?: string | null;
}) {
  return Effect.gen(function* () {
    const { courseId: selectedCourseId, viewMode } = input;
    const { onMain, noHead, selectedVersionId } = yield* versionOnBranch(
      selectedCourseId,
      input.branchParam ?? null,
      input.selectedVersionId
    );
    const courseOps = yield* CourseOperationsService;
    const commitOps = yield* CommitOperationsService;
    const learningGoalOps = yield* LearningGoalOperationsService;

    const courses = yield* courseOps.getCourses();

    const versions = yield* commitOps.getDraftAndCommits(selectedCourseId);

    let selectedVersion: DraftOrCommitRow | undefined = undefined;

    if (selectedVersionId) {
      selectedVersion = yield* commitOps
        .resolveCommitRef(selectedVersionId)
        .pipe(
          Effect.flatMap((id) => commitOps.getDraftOrCommitById(id)),
          Effect.catchTags({
            NotFoundError: () => Effect.succeed(undefined),
            AmbiguousCommitIdError: () => Effect.succeed(undefined),
          })
        );
    } else {
      selectedVersion = yield* commitOps.getDraft(selectedCourseId);
    }

    const selectedCourse = yield* courseOps
      .getCourseWithSlimClipsById(selectedCourseId, selectedVersion?.id)
      .pipe(
        Effect.andThen((course) => {
          if (!course) {
            return undefined;
          }

          const shown = noHead ? { ...course, versions: [] } : course;
          return {
            ...shown,
            sections: shown.versions[0]?.sections ?? [],
          };
        })
      );

    const draftOrCommitId = selectedCourse?.versions[0]?.id;
    const courseGoalRows = draftOrCommitId
      ? yield* learningGoalOps.listLearningGoalsByVersionId(draftOrCommitId)
      : [];
    const courseLearningGoals = courseGoalRows.map(toChapterGoalOption);
    const courseGoalIds = new Set(courseLearningGoals.map((g) => g.id));
    const servingChapterIds = new Map(
      courseGoalRows.map((g) => [g.id, g.chapterIds] as const)
    );

    const allVideos = selectedCourse?.sections.flatMap((s) =>
      s.lessons.flatMap((l) => l.videos)
    );

    const slimCourse = selectedCourse
      ? (() => {
          const { versions, sections, ...courseRest } = selectedCourse;
          // A duplicate quiz id belongs to no single video, so it cannot come
          // out of computeVideoWarnings. One walk of the course names every
          // video in a clash, and each of them carries the warning on its row —
          // the pair is only fixable when both ends are visible.
          const videosInQuizIdClash = new Set(
            findCourseQuizIdCollisions(sections).flatMap((collision) =>
              collision.uses.map((use) => use.videoId)
            )
          );
          return {
            ...courseRest,
            learningGoals: courseLearningGoals,
            sections: sections.map((section) => {
              const { lessons, learningGoals, ...sectionRest } = section;
              const slimLessons = lessons.map((lesson) => {
                const { videos, ...lessonRest } = lesson;
                return {
                  ...lessonRest,
                  videos: videos.map((video) => {
                    const slim = {
                      ...toSlimVideo(video),
                      chapters: planChapters(video, courseGoalIds),
                    };
                    return videosInQuizIdClash.has(video.id)
                      ? {
                          ...slim,
                          warnings: [
                            ...slim.warnings,
                            { kind: "duplicateQuizId" as const },
                          ],
                        }
                      : slim;
                  }),
                  lessonWarnings: computeLessonWarnings({ videos }),
                };
              });

              const hasUnfilmedVideo = sectionHasUnfilmedVideo(
                lessons.flatMap((lesson) =>
                  lesson.videos.map((video) => ({
                    filmed: video.clips.length > 0,
                  }))
                )
              );
              return {
                ...sectionRest,
                learningGoals: learningGoals.map((goal) => ({
                  ...goal,
                  warnings: computeLearningGoalWarnings({
                    sectionHasUnfilmedVideo: hasUnfilmedVideo,
                    servingChapterIds: servingChapterIds.get(goal.id) ?? [],
                  }),
                })),
                lessons: slimLessons,
              };
            }),
          };
        })()
      : undefined;

    const lessons: { id: string; fullPath: string }[] = [];

    const hasExportedVideoMap = selectedCourse
      ? runtimeLive.runPromise(
          loadExportStatusMap({
            courseId: selectedCourse.id,
            videos: (allVideos ?? []).map((v) => ({
              id: v.id,
              format: v.format,
              clips: toExportClips(v.clips),
            })),
          })
        )
      : Promise.resolve({} as Record<string, boolean>);

    const lessonFsMaps = runtimeLive.runPromise(loadLessonFsMaps({ lessons }));

    // Derived in-memory from selectedCourse's already-fetched tree rather
    // than a second `getVideoTranscripts` round trip — both walk the same
    // course→versions→sections→lessons→videos→{clips,chapters} shape with
    // the same filters, so a separate 5-level query here was pure waste.
    // Still a Promise, matching what `copy-transcript-modal.tsx`'s `use()`
    // expects.
    const videoTranscripts = Promise.resolve(
      Object.fromEntries(
        (selectedCourse?.versions[0]?.sections ?? []).flatMap((section) =>
          section.lessons.flatMap((lesson) =>
            lesson.videos.map(
              (video) =>
                [
                  video.id,
                  formatProseTranscript(
                    toTranscriptItems(video.clips, video.chapters)
                  ),
                ] as const
            )
          )
        )
      )
    );

    const isDraft = isEditable(onMain, selectedVersion);

    return {
      courses,
      selectedCourse: slimCourse,
      versions,
      selectedVersion,
      isDraft,
      hasExportedVideoMap,
      lessonFsMaps,
      videoTranscripts,
      viewMode,
      branchParam: input.branchParam ?? null,
    };
  });
}
