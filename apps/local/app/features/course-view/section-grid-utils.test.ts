import { describe, expect, it } from "vitest";
import { computeSectionSwap, filterLessons } from "./section-grid-utils";
import type { Lesson } from "./course-view-types";

function makeLesson(overrides: Partial<Lesson> = {}): Lesson {
  return {
    id: "lesson-1",
    sectionId: "section-1",
    previousCommitLessonId: null,
    path: "lesson-path",
    title: null,
    description: null,
    icon: null,
    priority: 2,
    dependencies: null,
    authoringStatus: "done",
    createdAt: "2026-01-01",
    order: "a0",
    videos: [],
    ...overrides,
  } as Lesson;
}

const noFilters = {
  priorityFilter: [] as number[],
  iconFilter: [] as string[],
  todoFilter: false,
  searchQuery: "",
};

describe("filterLessons", () => {
  it("todo filter includes lesson with authoringStatus=todo and videos with clips", () => {
    const lessons = [
      makeLesson({
        authoringStatus: "todo",
        videos: [
          { id: "v1", title: "v.mp4", clipCount: 5, totalDuration: 100 },
        ] as Lesson["videos"],
      }),
    ];
    const { filteredLessons } = filterLessons(lessons, {
      ...noFilters,
      todoFilter: true,
    });
    expect(filteredLessons).toHaveLength(1);
  });

  it("todo filter excludes lesson with authoringStatus=done", () => {
    const lessons = [makeLesson({ authoringStatus: "done" })];
    const { filteredLessons } = filterLessons(lessons, {
      ...noFilters,
      todoFilter: true,
    });
    expect(filteredLessons).toHaveLength(0);
  });

  it("todo filter excludes lessons with null authoringStatus", () => {
    const lessons = [makeLesson({ authoringStatus: null })];
    const { filteredLessons } = filterLessons(lessons, {
      ...noFilters,
      todoFilter: true,
    });
    expect(filteredLessons).toHaveLength(0);
  });

  it("todo filter combined with priority filter excludes non-matching priorities", () => {
    const lessons = [
      makeLesson({ id: "p1", authoringStatus: "todo", priority: 1 }),
      makeLesson({ id: "p2", authoringStatus: "todo", priority: 2 }),
    ];
    const { filteredLessons } = filterLessons(lessons, {
      ...noFilters,
      todoFilter: true,
      priorityFilter: [1],
    });
    expect(filteredLessons).toHaveLength(1);
    expect(filteredLessons[0]!.id).toBe("p1");
  });

  it("returns all lessons when no filters are active", () => {
    const lessons = [
      makeLesson({ id: "l1", authoringStatus: "todo" }),
      makeLesson({ id: "l2", authoringStatus: "done" }),
      makeLesson({ id: "l3", authoringStatus: null }),
    ];
    const { filteredLessons, hasActiveFilters } = filterLessons(
      lessons,
      noFilters
    );
    expect(hasActiveFilters).toBe(false);
    expect(filteredLessons).toHaveLength(3);
  });
});

describe("computeSectionSwap", () => {
  const ids = ["s1", "s2", "s3"];

  it("moves a section up by swapping with its predecessor", () => {
    expect(computeSectionSwap(ids, "s2", "up")).toEqual(["s2", "s1", "s3"]);
  });

  it("moves a section down by swapping with its successor", () => {
    expect(computeSectionSwap(ids, "s2", "down")).toEqual(["s1", "s3", "s2"]);
  });

  it("returns null when moving the first section up", () => {
    expect(computeSectionSwap(ids, "s1", "up")).toBeNull();
  });

  it("returns null when moving the last section down", () => {
    expect(computeSectionSwap(ids, "s3", "down")).toBeNull();
  });

  it("returns null for an unknown section id", () => {
    expect(computeSectionSwap(ids, "unknown", "up")).toBeNull();
  });

  it("returns null for a single section in either direction", () => {
    expect(computeSectionSwap(["only"], "only", "up")).toBeNull();
    expect(computeSectionSwap(["only"], "only", "down")).toBeNull();
  });

  it("returns null for an empty array", () => {
    expect(computeSectionSwap([], "any", "up")).toBeNull();
    expect(computeSectionSwap([], "any", "down")).toBeNull();
  });

  it("does not mutate the input array", () => {
    const original = ["s1", "s2", "s3"];
    const copy = [...original];
    computeSectionSwap(original, "s2", "up");
    expect(original).toEqual(copy);
  });
});
