import {
  effectiveAuthoringStatus,
  isTodoLesson,
} from "@cvm/core/lib/authoring-status";
import type { DraftOrCommitState } from "@cvm/core/db/schema";
import { matchByLineage } from "@cvm/core/services/tree-diff";
import type { TranscriptItem } from "@/lib/transcript-builder";
import { toDiffArray } from "@/lib/transcript-builder";

export type CommitWithStructure = {
  id: string;
  name: string;
  description: string;
  commitState: DraftOrCommitState;
  createdAt: Date;
  sections: Array<{
    id: string;
    lineageId: string;
    path: string;
    lessons: Array<{
      id: string;
      lineageId: string;
      path: string;
      authoringStatus: "todo" | "done" | null;
      videos: Array<{
        id: string;
        lineageId: string;
        title: string;
        transcript: TranscriptItem[];
      }>;
    }>;
  }>;
};

type Lesson = CommitWithStructure["sections"][number]["lessons"][number];
type VideoEntry = Lesson["videos"][number];

export type VideoChange =
  | {
      type: "updated";
      videoTitle: string;
      oldClips: string[];
      newClips: string[];
    }
  | { type: "new"; videoTitle: string }
  | { type: "deleted"; videoTitle: string };

export type CommitChanges = {
  newLessons: Array<{
    sectionPath: string;
    lessonPath: string;
    videoTitles: string[];
    authoringStatus: "todo" | "done" | null;
  }>;
  renamedSections: Array<{ oldPath: string; newPath: string }>;
  renamedLessons: Array<{
    sectionPath: string;
    oldPath: string;
    newPath: string;
  }>;
  updatedLessons: Array<{
    sectionPath: string;
    lessonPath: string;
    videoChanges: VideoChange[];
  }>;
  markedReady: Array<{ sectionPath: string; lessonPath: string }>;
  markedTodo: Array<{ sectionPath: string; lessonPath: string }>;
  deletedSections: Array<{ sectionPath: string }>;
  deletedLessons: Array<{
    sectionPath: string;
    lessonPath: string;
    videoTitles: string[];
  }>;
};

function videoHasClipContent(video: VideoEntry): boolean {
  return video.transcript.some((item) => item.type === "clip");
}

function lessonHasContent(lesson: Lesson): boolean {
  return lesson.videos.some(videoHasClipContent);
}

type VideoData = { videoTitle: string; diffArray: string[] };

type LessonLookupEntry = {
  sectionLineageId: string;
  sectionPath: string;
  lessonPath: string;
  lesson: Lesson;
  videosByLineage: Map<string, VideoData>;
};

const diffArrayOf = (video: VideoEntry): string[] =>
  toDiffArray(video.transcript).map((line) => line.trim());

function buildLessonLookup(
  commit: CommitWithStructure
): Map<string, LessonLookupEntry> {
  const lookup = new Map<string, LessonLookupEntry>();
  for (const section of commit.sections) {
    for (const lesson of section.lessons) {
      const videosByLineage = new Map<string, VideoData>();
      for (const video of lesson.videos) {
        videosByLineage.set(video.lineageId, {
          videoTitle: video.title,
          diffArray: diffArrayOf(video),
        });
      }
      lookup.set(lesson.lineageId, {
        sectionLineageId: section.lineageId,
        sectionPath: section.path,
        lessonPath: lesson.path,
        lesson,
        videosByLineage,
      });
    }
  }
  return lookup;
}

function getVideosWithContent(lesson: Lesson): string[] {
  return lesson.videos.filter(videoHasClipContent).map((v) => v.title);
}

function detectVideoChanges(
  currentLesson: Lesson,
  prevEntry: LessonLookupEntry
): VideoChange[] {
  const changes: VideoChange[] = [];
  const currentLineages = new Set<string>();

  for (const video of currentLesson.videos) {
    currentLineages.add(video.lineageId);
    const videoTitle = video.title;
    const currentItems = diffArrayOf(video);
    const prevVideo = prevEntry.videosByLineage.get(video.lineageId);
    if (!prevVideo || prevVideo.diffArray.length === 0) {
      if (currentItems.length > 0) {
        changes.push({ type: "new", videoTitle });
      }
    } else if (currentItems.length === 0) {
      changes.push({ type: "deleted", videoTitle });
    } else if (prevVideo.diffArray.join(" ") !== currentItems.join(" ")) {
      changes.push({
        type: "updated",
        videoTitle,
        oldClips: prevVideo.diffArray,
        newClips: currentItems,
      });
    }
  }

  for (const [lineageId, prevVideo] of prevEntry.videosByLineage) {
    if (!currentLineages.has(lineageId) && prevVideo.diffArray.length > 0) {
      changes.push({ type: "deleted", videoTitle: prevVideo.videoTitle });
    }
  }

  return changes;
}

function stripNumericPrefix(path: string): string {
  return path.replace(/^[\d.]+-/, "");
}

function hasNameChanged(oldPath: string, newPath: string): boolean {
  return stripNumericPrefix(oldPath) !== stripNumericPrefix(newPath);
}

export function detectChanges(
  newer: CommitWithStructure,
  older: CommitWithStructure
): CommitChanges {
  const changes: CommitChanges = {
    newLessons: [],
    renamedSections: [],
    renamedLessons: [],
    updatedLessons: [],
    markedReady: [],
    markedTodo: [],
    deletedSections: [],
    deletedLessons: [],
  };

  const prevLessonLookup = buildLessonLookup(older);
  const sectionMatch = matchByLineage(older.sections, newer.sections);
  const lessonMatch = matchByLineage(
    older.sections.flatMap((s) => s.lessons),
    newer.sections.flatMap((s) => s.lessons)
  );

  for (const section of newer.sections) {
    const prevSectionPath = sectionMatch.beforeByLineage.get(
      section.lineageId
    )?.path;
    if (
      prevSectionPath !== undefined &&
      hasNameChanged(prevSectionPath, section.path)
    ) {
      changes.renamedSections.push({
        oldPath: prevSectionPath,
        newPath: section.path,
      });
    }

    for (const lesson of section.lessons) {
      const currentHasContent = lessonHasContent(lesson);
      const isTodo = isTodoLesson(lesson);
      const prevLesson = prevLessonLookup.get(lesson.lineageId);

      if (!prevLesson) {
        if (currentHasContent || isTodo) {
          changes.newLessons.push({
            sectionPath: section.path,
            lessonPath: lesson.path,
            videoTitles: getVideosWithContent(lesson),
            authoringStatus: lesson.authoringStatus,
          });
        }
        continue;
      }

      const prevHadContent = lessonHasContent(prevLesson.lesson);
      const prevStatus = effectiveAuthoringStatus(
        prevLesson.lesson.authoringStatus
      );
      const curStatus = effectiveAuthoringStatus(lesson.authoringStatus);

      if (prevStatus !== curStatus) {
        if (prevStatus === "todo" && curStatus === "done") {
          changes.markedReady.push({
            sectionPath: section.path,
            lessonPath: lesson.path,
          });
        } else {
          changes.markedTodo.push({
            sectionPath: section.path,
            lessonPath: lesson.path,
          });
        }
        // Status transitions take precedence — skip the rename bucket for
        // this lesson. Still emit any video-content changes below.
        if (prevHadContent && currentHasContent) {
          const videoChanges = detectVideoChanges(lesson, prevLesson);
          if (videoChanges.length > 0) {
            changes.updatedLessons.push({
              sectionPath: section.path,
              lessonPath: lesson.path,
              videoChanges,
            });
          }
        }
      } else if (!prevHadContent && currentHasContent) {
        changes.newLessons.push({
          sectionPath: section.path,
          lessonPath: lesson.path,
          videoTitles: getVideosWithContent(lesson),
          authoringStatus: lesson.authoringStatus,
        });
      } else if (prevHadContent && !currentHasContent) {
        changes.deletedLessons.push({
          sectionPath: section.path,
          lessonPath: prevLesson.lessonPath,
          videoTitles: [...prevLesson.videosByLineage.values()]
            .filter((v) => v.diffArray.length > 0)
            .map((v) => v.videoTitle),
        });
      } else if (prevHadContent && currentHasContent) {
        const moved = prevLesson.sectionLineageId !== section.lineageId;
        if (moved) {
          changes.renamedLessons.push({
            sectionPath: section.path,
            oldPath: `${prevLesson.sectionPath}/${prevLesson.lessonPath}`,
            newPath: `${section.path}/${lesson.path}`,
          });
        } else if (hasNameChanged(prevLesson.lessonPath, lesson.path)) {
          changes.renamedLessons.push({
            sectionPath: section.path,
            oldPath: prevLesson.lessonPath,
            newPath: lesson.path,
          });
        }

        const videoChanges = detectVideoChanges(lesson, prevLesson);
        if (videoChanges.length > 0) {
          changes.updatedLessons.push({
            sectionPath: section.path,
            lessonPath: lesson.path,
            videoChanges,
          });
        }
      }
    }
  }

  const removedSections = new Set(sectionMatch.removed);
  for (const prevSection of older.sections) {
    if (removedSections.has(prevSection)) {
      changes.deletedSections.push({ sectionPath: prevSection.path });
    } else {
      for (const prevLesson of prevSection.lessons) {
        if (
          !lessonMatch.afterByLineage.has(prevLesson.lineageId) &&
          lessonHasContent(prevLesson)
        ) {
          changes.deletedLessons.push({
            sectionPath: prevSection.path,
            lessonPath: prevLesson.path,
            videoTitles: getVideosWithContent(prevLesson),
          });
        }
      }
    }
  }

  return changes;
}
