import { BranchBarService } from "@cvm/core/services/branch-bar.server";
import { TargetBranch } from "@cvm/core/services/target-branch";
import { Effect } from "effect";
import {
  NO_ANIMATIC_NEIGHBOURS,
  animaticNeighbours,
  type AnimaticNeighbours,
} from "@/features/animatic/animatic-course-walk";
import {
  sectionRunTime,
  type AnimaticSectionLesson,
} from "@/features/animatic/animatic-section-clock";
import { clipMockupSpeechSeconds } from "@/features/animatic/animatic-timeline";
import { ClipMockupCommentOperationsService } from "@/services/db-clip-mockup-comment-operations.server";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";

export const loadCourseAround = (videoId: string) =>
  Effect.gen(function* () {
    const videoOps = yield* VideoOperationsService;
    const courseOps = yield* CourseOperationsService;
    const clipMockupOps = yield* ClipMockupOperationsService;
    const nothingAround: {
      sectionLessons: AnimaticSectionLesson[];
      neighbours: AnimaticNeighbours;
    } = { sectionLessons: [], neighbours: NO_ANIMATIC_NEIGHBOURS };

    const video = yield* videoOps.getVideoWithLessonById(videoId);
    const lesson = video.lesson;
    if (!lesson) return nothingAround;

    const branch = yield* (yield* BranchBarService).paramOfVideo(videoId);
    const navigation = courseOps.getCourseNavigationData(
      lesson.section.commit.repo.id
    );
    const courseNav = yield* branch === null
      ? navigation
      : Effect.provideService(
          navigation,
          TargetBranch,
          TargetBranch.named(branch)
        );
    const sections = courseNav.versions[0]?.sections ?? [];
    const section = sections.find(
      (candidate) => candidate.id === lesson.section.id
    );
    if (!section) return nothingAround;

    const courseSections = sections.map((s) => ({
      videoIds: s.lessons.flatMap((l) => l.videos.map((v) => v.id)),
    }));
    const withClipMockups = yield* clipMockupOps.listVideoIdsWithClipMockups(
      courseSections.flatMap((s) => s.videoIds)
    );
    const neighbours = animaticNeighbours({
      sections: courseSections,
      withClipMockups: new Set(withClipMockups),
      currentVideoId: videoId,
    });

    const videoIds = section.lessons.flatMap((l) => l.videos.map((v) => v.id));
    const durationRows =
      yield* clipMockupOps.listClipMockupDurationsByVideoIds(videoIds);
    const durationsByVideo = new Map<string, number[]>();
    for (const row of durationRows) {
      const list = durationsByVideo.get(row.videoId) ?? [];
      list.push(clipMockupSpeechSeconds(row));
      durationsByVideo.set(row.videoId, list);
    }

    const sectionLessons = section.lessons.map((l): AnimaticSectionLesson => ({
      videos: l.videos.map((v) => ({
        id: v.id,
        title: v.title,
        durationsSeconds: durationsByVideo.get(v.id) ?? [],
      })),
    }));
    return { sectionLessons, neighbours };
  });

export const loadSectionReview = Effect.fn("loadSectionReview")(function* (
  videoId: string
) {
  const clipOps = yield* ClipOperationsService;
  const commentOps = yield* ClipMockupCommentOperationsService;

  const { sectionLessons, neighbours } = yield* loadCourseAround(videoId);
  const othersToWatch = sectionLessons
    .flatMap((lesson) => lesson.videos)
    .filter((video) => video.durationsSeconds.length > 0)
    .map((video) => video.id)
    .filter((id) => id !== videoId);
  const filmedRows = yield* clipOps.listClipSecondsByVideoIds(othersToWatch);
  const filmedSeconds = new Map(
    filmedRows.map((row) => [row.videoId, row.seconds])
  );
  const comments = yield* commentOps.listClipMockupCommentsByVideoId(videoId);

  return {
    neighbours,
    sectionAround: sectionRunTime({
      lessons: sectionLessons.map((lesson) => ({
        videos: lesson.videos.map((video) =>
          video.id === videoId
            ? { ...video, durationsSeconds: [] }
            : { ...video, filmedSeconds: filmedSeconds.get(video.id) ?? 0 }
        ),
      })),
      currentVideoId: videoId,
      currentDurationsSeconds: [],
    }),
    comments: comments.map(({ id, clipMockupId, chapterId, body }) => ({
      id,
      clipMockupId,
      chapterId,
      body,
    })),
  };
});
