import { describe, expect, it } from "vitest";
import {
  buildLessonDropEvent,
  computeCourseStats,
  computeTodoCount,
} from "./course-editor-helpers";
import type { Lesson, Section } from "./course-view-types";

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
    authoringStatus: "done",
    createdAt: "2026-01-01",
    order: "a0",
    videos: [],
    ...overrides,
  } as Lesson;
}

function makeSection(
  lessons: Lesson[],
  overrides: Partial<Section> = {}
): Section {
  return {
    id: "section-1",
    path: "section-path",
    order: "a0",
    lessons,
    ...overrides,
  } as Section;
}

const noFilters = { priorityFilter: [], iconFilter: [], searchQuery: "" };

describe("buildLessonDropEvent", () => {
  const sections = [
    {
      id: "s1",
      lessons: [
        { id: "a" },
        { id: "b" },
        { id: "c" },
        { id: "d" },
        { id: "e" },
      ],
    },
    { id: "s2", lessons: [{ id: "x" }, { id: "y" }] },
  ];

  it("bulk-reorders all selected lessons when bulkDragIds has multiple IDs", () => {
    const result = buildLessonDropEvent({
      sections,
      lessonId: "c",
      drop: { targetSectionId: "s1", beforeLessonId: "e" },
      bulkDragIds: new Set(["a", "c"]),
    });
    expect(result).toEqual({
      type: "reorder-lessons",
      sectionId: "s1",
      lessonIds: ["b", "d", "a", "c", "e"],
    });
  });

  it("single-reorders when bulkDragIds is null", () => {
    const result = buildLessonDropEvent({
      sections,
      lessonId: "c",
      drop: { targetSectionId: "s1", beforeLessonId: "e" },
      bulkDragIds: null,
    });
    expect(result).toEqual({
      type: "reorder-lessons",
      sectionId: "s1",
      lessonIds: ["a", "b", "d", "c", "e"],
    });
  });

  it("single-reorders when bulkDragIds has only one ID", () => {
    const result = buildLessonDropEvent({
      sections,
      lessonId: "c",
      drop: { targetSectionId: "s1", beforeLessonId: "e" },
      bulkDragIds: new Set(["c"]),
    });
    expect(result).toEqual({
      type: "reorder-lessons",
      sectionId: "s1",
      lessonIds: ["a", "b", "d", "c", "e"],
    });
  });

  it("returns move-lesson-to-section for a single cross-section drop", () => {
    const result = buildLessonDropEvent({
      sections,
      lessonId: "c",
      drop: { targetSectionId: "s2", beforeLessonId: "y" },
      bulkDragIds: null,
    });
    expect(result).toEqual({
      type: "move-lesson-to-section",
      lessonId: "c",
      targetSectionId: "s2",
      beforeLessonId: "y",
    });
  });

  it("returns move-lessons-to-section for a multi-select cross-section drop", () => {
    const result = buildLessonDropEvent({
      sections,
      lessonId: "c",
      drop: { targetSectionId: "s2", beforeLessonId: "y" },
      bulkDragIds: new Set(["a", "c"]),
    });
    // The whole selection moves, ordered by position in the source section.
    expect(result).toEqual({
      type: "move-lessons-to-section",
      lessonIds: ["a", "c"],
      targetSectionId: "s2",
      beforeLessonId: "y",
    });
  });

  it("returns null when source section is not found", () => {
    const result = buildLessonDropEvent({
      sections,
      lessonId: "unknown",
      drop: { targetSectionId: "s1", beforeLessonId: "a" },
      bulkDragIds: null,
    });
    expect(result).toBeNull();
  });

  it("returns null when within-section reorder is a no-op", () => {
    const result = buildLessonDropEvent({
      sections,
      lessonId: "a",
      drop: { targetSectionId: "s1", beforeLessonId: "b" },
      bulkDragIds: null,
    });
    expect(result).toBeNull();
  });

  it("returns null when bulk reorder is a no-op", () => {
    const result = buildLessonDropEvent({
      sections,
      lessonId: "a",
      drop: { targetSectionId: "s1", beforeLessonId: "c" },
      bulkDragIds: new Set(["a", "b"]),
    });
    expect(result).toBeNull();
  });

  it("appends to end of section for single reorder", () => {
    const result = buildLessonDropEvent({
      sections,
      lessonId: "a",
      drop: { targetSectionId: "s1", beforeLessonId: null },
      bulkDragIds: null,
    });
    expect(result).toEqual({
      type: "reorder-lessons",
      sectionId: "s1",
      lessonIds: ["b", "c", "d", "e", "a"],
    });
  });

  it("appends to end of section for bulk reorder", () => {
    const result = buildLessonDropEvent({
      sections,
      lessonId: "a",
      drop: { targetSectionId: "s1", beforeLessonId: null },
      bulkDragIds: new Set(["a", "c"]),
    });
    expect(result).toEqual({
      type: "reorder-lessons",
      sectionId: "s1",
      lessonIds: ["b", "d", "e", "a", "c"],
    });
  });

  it("falls back to single reorder when bulkDragIds is empty", () => {
    const result = buildLessonDropEvent({
      sections,
      lessonId: "c",
      drop: { targetSectionId: "s1", beforeLessonId: "a" },
      bulkDragIds: new Set(),
    });
    expect(result).toEqual({
      type: "reorder-lessons",
      sectionId: "s1",
      lessonIds: ["c", "a", "b", "d", "e"],
    });
  });
});

describe("computeTodoCount", () => {
  it("counts a todo lesson as todo whether or not it has videos", () => {
    const sections = [
      makeSection([
        makeLesson({ id: "empty", authoringStatus: "todo", videos: [] }),
        makeLesson({
          id: "filmed",
          authoringStatus: "todo",
          videos: [
            { id: "v1", title: "v.mp4", clipCount: 5, totalDuration: 100 },
          ] as Lesson["videos"],
        }),
      ]),
    ];
    expect(computeTodoCount(sections, noFilters)).toBe(2);
  });

  it("does not count a done lesson as todo", () => {
    const sections = [
      makeSection([makeLesson({ authoringStatus: "done", videos: [] })]),
    ];
    expect(computeTodoCount(sections, noFilters)).toBe(0);
  });

  it("does not count a lesson with null authoringStatus", () => {
    const sections = [
      makeSection([
        makeLesson({
          authoringStatus: null,
          videos: [],
        }),
      ]),
    ];
    expect(computeTodoCount(sections, noFilters)).toBe(0);
  });

  it("returns zero for empty sections", () => {
    expect(computeTodoCount([], noFilters)).toBe(0);
  });

  it("excludes todo lessons that do not match priority filter", () => {
    const sections = [
      makeSection([
        makeLesson({ id: "p1", authoringStatus: "todo", priority: 1 }),
        makeLesson({ id: "p2", authoringStatus: "todo", priority: 2 }),
      ]),
    ];
    expect(
      computeTodoCount(sections, { ...noFilters, priorityFilter: [1] })
    ).toBe(1);
  });
});

describe("computeCourseStats", () => {
  const video = {
    id: "v1",
    title: "v.mp4",
    clipCount: 5,
    totalDuration: 120,
  } as Lesson["videos"][number];

  it("counts all lessons", () => {
    const sections = [
      makeSection([
        makeLesson({ id: "l1", videos: [video] }),
        makeLesson({ id: "l2", videos: [] }),
      ]),
    ];
    const stats = computeCourseStats(sections);
    expect(stats.totalLessons).toBe(2);
  });

  it("counts todo lessons", () => {
    const sections = [
      makeSection([
        makeLesson({ id: "l1", authoringStatus: "done" }),
        makeLesson({ id: "l2", authoringStatus: "todo" }),
        makeLesson({ id: "l3", authoringStatus: "todo" }),
      ]),
    ];
    const stats = computeCourseStats(sections);
    expect(stats.todoCount).toBe(2);
    expect(stats.totalLessons).toBe(3);
  });

  it("computes percentage from authoringStatus, not videos", () => {
    const sections = [
      makeSection([
        makeLesson({ id: "l1", authoringStatus: "done" }),
        makeLesson({ id: "l2", authoringStatus: "todo" }),
        makeLesson({ id: "l3", authoringStatus: "todo" }),
        makeLesson({ id: "l4", authoringStatus: "done" }),
      ]),
    ];
    const stats = computeCourseStats(sections);
    expect(stats.percentageComplete).toBe(50);
  });

  it("returns 0% when no lessons exist", () => {
    const stats = computeCourseStats([]);
    expect(stats.percentageComplete).toBe(0);
    expect(stats.totalLessons).toBe(0);
  });

  it("counts total videos across all lessons", () => {
    const video2 = { ...video, id: "v2" } as Lesson["videos"][number];
    const sections = [
      makeSection([
        makeLesson({ id: "l1", videos: [video, video2] }),
        makeLesson({ id: "l2", videos: [video] }),
      ]),
    ];
    const stats = computeCourseStats(sections);
    expect(stats.totalVideos).toBe(3);
  });

  describe("the free share (Free Videos)", () => {
    const freeVideo = (id: string, totalDuration: number) => ({
      ...video,
      id,
      totalDuration,
      free: true,
    });
    const paidVideo = (id: string, totalDuration: number) => ({
      ...video,
      id,
      totalDuration,
      free: false,
    });

    it("is free minutes over total minutes, across every Section", () => {
      const sections = [
        makeSection([makeLesson({ id: "l1", videos: [freeVideo("v1", 60)] })], {
          id: "s1",
        }),
        makeSection(
          [
            makeLesson({
              id: "l2",
              videos: [paidVideo("v2", 120), freeVideo("v3", 60)],
            }),
          ],
          { id: "s2" }
        ),
      ];
      const stats = computeCourseStats(sections);
      expect(stats.freeDurationSeconds).toBe(120);
      expect(stats.freePercentage).toBe(50);
    });

    it("rounds to a whole percentage", () => {
      const sections = [
        makeSection([
          makeLesson({
            id: "l1",
            videos: [freeVideo("v1", 100), paidVideo("v2", 200)],
          }),
        ]),
      ];
      expect(computeCourseStats(sections).freePercentage).toBe(33);
    });

    it("is null while no Video is free, so nothing shows", () => {
      const sections = [
        makeSection([makeLesson({ id: "l1", videos: [paidVideo("v1", 60)] })]),
      ];
      expect(computeCourseStats(sections).freePercentage).toBeNull();
    });

    it("is 0 when the only free Videos have no footage yet", () => {
      const sections = [
        makeSection([
          makeLesson({
            id: "l1",
            videos: [freeVideo("v1", 0), paidVideo("v2", 0)],
          }),
        ]),
      ];
      expect(computeCourseStats(sections).freePercentage).toBe(0);
    });
  });

  it("computes total duration across all lessons", () => {
    const longVideo = {
      ...video,
      id: "v2",
      totalDuration: 300,
    } as Lesson["videos"][number];
    const sections = [
      makeSection([
        makeLesson({ id: "l1", videos: [video] }),
        makeLesson({ id: "l2", videos: [longVideo] }),
      ]),
    ];
    const stats = computeCourseStats(sections);
    expect(stats.totalDurationSeconds).toBe(420);
  });

  it("accumulates across multiple sections", () => {
    const sections = [
      makeSection(
        [makeLesson({ id: "l1", videos: [video], authoringStatus: "done" })],
        { id: "s1" }
      ),
      makeSection(
        [makeLesson({ id: "l2", videos: [video], authoringStatus: "done" })],
        { id: "s2" }
      ),
    ];
    const stats = computeCourseStats(sections);
    expect(stats.totalLessons).toBe(2);
    expect(stats.todoCount).toBe(0);
    expect(stats.totalVideos).toBe(2);
    expect(stats.totalDurationSeconds).toBe(240);
    expect(stats.percentageComplete).toBe(100);
  });

  it("rounds percentage to nearest integer", () => {
    const sections = [
      makeSection([
        makeLesson({ id: "l1", authoringStatus: "done" }),
        makeLesson({ id: "l2", authoringStatus: "todo" }),
        makeLesson({ id: "l3", authoringStatus: "todo" }),
      ]),
    ];
    const stats = computeCourseStats(sections);
    expect(stats.percentageComplete).toBe(33);
  });

  it("reaches 100% only when no lessons are todo", () => {
    const sections = [
      makeSection([
        makeLesson({ id: "l1", authoringStatus: "done" }),
        makeLesson({ id: "l2", authoringStatus: "done" }),
      ]),
    ];
    const stats = computeCourseStats(sections);
    expect(stats.percentageComplete).toBe(100);
    expect(stats.todoCount).toBe(0);
  });

  it("counts a lesson with no authoringStatus as done", () => {
    const sections = [
      makeSection([
        makeLesson({ id: "l1", authoringStatus: null }),
        makeLesson({ id: "l2", authoringStatus: null }),
        makeLesson({ id: "l3", authoringStatus: null }),
        makeLesson({ id: "l4", authoringStatus: "done" }),
      ]),
    ];
    const stats = computeCourseStats(sections);
    expect(stats.doneCount).toBe(4);
    expect(stats.todoCount).toBe(0);
    expect(stats.percentageComplete).toBe(100);
  });
});
