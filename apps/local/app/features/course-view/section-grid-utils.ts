import { isTodoLesson } from "@cvm/core/lib/authoring-status";
import type { Lesson } from "./course-view-types";

export function filterLessons(
  lessons: Lesson[],
  opts: {
    priorityFilter: number[];
    iconFilter: string[];
    todoFilter: boolean;
    searchQuery: string;
  }
): { filteredLessons: Lesson[]; hasActiveFilters: boolean } {
  const { priorityFilter, iconFilter, todoFilter, searchQuery } = opts;
  const hasActiveFilters =
    priorityFilter.length > 0 ||
    iconFilter.length > 0 ||
    todoFilter ||
    searchQuery.length > 0;

  if (!hasActiveFilters) return { filteredLessons: lessons, hasActiveFilters };

  const filteredLessons = lessons.filter((lesson) => {
    const passesPriorityFilter =
      priorityFilter.length === 0 ||
      priorityFilter.includes(lesson.priority ?? 2);
    const passesIconFilter =
      iconFilter.length === 0 || iconFilter.includes(lesson.icon ?? "watch");
    const passesTodoFilter = !todoFilter || isTodoLesson(lesson);
    const passesSearch = (() => {
      if (!searchQuery) return true;
      const q = searchQuery.toLowerCase();
      if (lesson.path.toLowerCase().includes(q)) return true;
      if (lesson.title?.toLowerCase().includes(q)) return true;
      if (lesson.description?.toLowerCase().includes(q)) return true;
      return lesson.videos.some((v) => v.title.toLowerCase().includes(q));
    })();
    return (
      passesPriorityFilter &&
      passesIconFilter &&
      passesTodoFilter &&
      passesSearch
    );
  });

  return { filteredLessons, hasActiveFilters };
}

export function computeSectionSwap(
  sectionIds: string[],
  sectionId: string,
  direction: "up" | "down"
): string[] | null {
  const idx = sectionIds.indexOf(sectionId);
  if (idx === -1) return null;
  const swapIdx = direction === "up" ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= sectionIds.length) return null;
  const result = [...sectionIds];
  result[idx] = sectionIds[swapIdx]!;
  result[swapIdx] = sectionIds[idx]!;
  return result;
}

export function calcSectionDuration(lessons: Lesson[]): number {
  return lessons.reduce(
    (acc, lesson) =>
      acc +
      lesson.videos.reduce(
        (videoAcc, video) => videoAcc + video.totalDuration,
        0
      ),
    0
  );
}
