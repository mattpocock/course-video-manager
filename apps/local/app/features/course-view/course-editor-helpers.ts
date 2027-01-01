import type { CourseEditorEvent } from "@/services/course-editor-service";
import { isTodoLesson } from "@cvm/core/lib/authoring-status";
import type { DragEndEvent } from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import {
  resolveLessonMove,
  type LessonDrop,
  type LessonMove,
} from "@/packages/lesson-reorder";
import type { Section } from "./course-view-types";

type DragItem = {
  id: string;
  title?: string | null;
  path: string;
};

/**
 * Section reorder handler. Ordering against the Learning Goal graph is not
 * checked here; the Planning Diagram's Planning Flags surface it.
 */
export function createSectionDragHandler(
  submitEvent: (event: CourseEditorEvent) => void
) {
  return (sections: { id: string; lessons: DragItem[] }[], _draftId: string) =>
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;

      const fromIndex = sections.findIndex((s) => s.id === active.id);
      const toIndex = sections.findIndex((s) => s.id === over.id);
      if (fromIndex === -1 || toIndex === -1) return;

      const newOrder = arrayMove(sections, fromIndex, toIndex);

      submitEvent({
        type: "reorder-sections",
        sectionIds: newOrder.map((s) => s.id),
      });
    };
}

/** The course editor event that makes a shared reorder module's move. */
export function lessonMoveToEditorEvent(move: LessonMove): CourseEditorEvent {
  if (move.kind === "reorder") {
    return {
      type: "reorder-lessons",
      sectionId: move.sectionId,
      lessonIds: move.lessonIds,
    };
  }
  const [lessonId, ...rest] = move.lessonIds;
  if (lessonId !== undefined && rest.length === 0) {
    return {
      type: "move-lesson-to-section",
      lessonId,
      targetSectionId: move.targetSectionId,
      beforeLessonId: move.beforeLessonId,
    };
  }
  return {
    type: "move-lessons-to-section",
    lessonIds: move.lessonIds,
    targetSectionId: move.targetSectionId,
    beforeLessonId: move.beforeLessonId,
  };
}

/** The course editor event a resolved Lesson drop sends, or `null` for a no-op. */
export function buildLessonDropEvent(opts: {
  sections: { id: string; lessons: { id: string }[] }[];
  lessonId: string;
  drop: LessonDrop;
  bulkDragIds: Set<string> | null;
}): CourseEditorEvent | null {
  const { bulkDragIds, ...rest } = opts;
  const move = resolveLessonMove({ ...rest, bulkLessonIds: bulkDragIds });
  return move ? lessonMoveToEditorEvent(move) : null;
}

export function computeTodoCount(
  sections: Section[],
  filters: {
    priorityFilter: number[];
    iconFilter: string[];
    searchQuery: string;
  }
) {
  const { priorityFilter, iconFilter, searchQuery } = filters;
  let todo = 0;
  for (const section of sections) {
    for (const lesson of section.lessons) {
      const passesPriority =
        priorityFilter.length === 0 ||
        priorityFilter.includes(lesson.priority ?? 2);
      const passesIcon =
        iconFilter.length === 0 || iconFilter.includes(lesson.icon ?? "watch");
      if (!passesPriority || !passesIcon) continue;

      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matchesPath = lesson.path.toLowerCase().includes(q);
        const matchesTitle = lesson.title?.toLowerCase().includes(q);
        const matchesDesc = lesson.description?.toLowerCase().includes(q);
        const matchesVideo = lesson.videos.some((v) =>
          v.title.toLowerCase().includes(q)
        );
        if (!matchesPath && !matchesTitle && !matchesDesc && !matchesVideo)
          continue;
      }

      if (isTodoLesson(lesson)) todo++;
    }
  }
  return todo;
}

export function computeCourseStats(sections: Section[]) {
  let totalLessons = 0;
  let todoCount = 0;
  let doneCount = 0;
  let totalVideos = 0;
  let totalDurationSeconds = 0;
  let freeDurationSeconds = 0;
  let hasFreeVideo = false;

  for (const section of sections) {
    for (const lesson of section.lessons) {
      totalLessons++;
      // null authoringStatus means done (see effectiveAuthoringStatus).
      if (isTodoLesson(lesson)) todoCount++;
      else doneCount++;
      totalVideos += lesson.videos.length;
      for (const video of lesson.videos) {
        totalDurationSeconds += video.totalDuration;
        if (video.free) {
          hasFreeVideo = true;
          freeDurationSeconds += video.totalDuration;
        }
      }
    }
  }

  const percentageComplete =
    totalLessons > 0 ? Math.round((doneCount / totalLessons) * 100) : 0;

  const freePercentage = !hasFreeVideo
    ? null
    : totalDurationSeconds > 0
      ? Math.round((freeDurationSeconds / totalDurationSeconds) * 100)
      : 0;

  return {
    totalLessons,
    todoCount,
    doneCount,
    totalVideos,
    totalDurationSeconds,
    freeDurationSeconds,
    freePercentage,
    percentageComplete,
  };
}
