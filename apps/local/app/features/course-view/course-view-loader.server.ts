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
} from "@/services/chapter-learning-goal-warnings";
import { runtimeLive } from "@/services/layer.server";
import {
  toTranscriptItems,
  formatProseTranscript,
} from "@/lib/transcript-builder";

/**
 * The shared course-view loader Effect, used by both the full course page and
 * the Section Workbench. Resolves the selected version, builds the slim
 * section→lesson→video→beat tree (Beat Descriptions included), and kicks
 * off the deferred filesystem/git/transcript work.
 *
 * The Section Workbench wraps this and narrows `selectedCourse.sections` to a
 * single section — see `_app.courses.$courseId.sections.$sectionId.tsx`.
 */
export function courseViewEffect(input: {
  courseId: string;
  selectedVersionId: string | null;
  viewMode: "expanded" | "compact";
}) {
  return Effect.gen(function* () {
    const { courseId: selectedCourseId, selectedVersionId, viewMode } = input;
    const courseOps = yield* CourseOperationsService;
    const commitOps = yield* CommitOperationsService;
    const learningGoalOps = yield* LearningGoalOperationsService;

    const courses = yield* courseOps.getCourses();

    const versions = yield* commitOps.getDraftAndCommits(selectedCourseId);

    let selectedVersion: DraftOrCommitRow | undefined = undefined;

    if (selectedVersionId) {
      selectedVersion = yield* commitOps
        .getDraftOrCommitById(selectedVersionId)
        .pipe(
          Effect.catchTag("NotFoundError", () => Effect.succeed(undefined))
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

          return {
            ...course,
            sections: course.versions[0]?.sections ?? [],
          };
        })
      );

    const courseVersionId = selectedCourse?.versions[0]?.id;
    const courseLearningGoals = courseVersionId
      ? (yield* learningGoalOps.listLearningGoalsByVersionId(
          courseVersionId
        )).map((goal) => ({
          id: goal.id,
          title: goal.title,
          lessonId: goal.lessonId,
        }))
      : [];
    const courseGoalIds = new Set(courseLearningGoals.map((g) => g.id));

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

              const servers = slimLessons.flatMap((lesson) =>
                lesson.videos.flatMap((video) => [
                  ...video.chapters,
                  ...video.beats,
                ])
              );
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
                    learningGoalId: goal.id,
                    sectionHasUnfilmedVideo: hasUnfilmedVideo,
                    servers,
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

    const isDraft = selectedVersion?.commitState === "draft";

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
    };
  });
}
