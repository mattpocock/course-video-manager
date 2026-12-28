import { describe, expect, it } from "vitest";
import { undoLessonMove } from "../index";

const sections = [
  { id: "s1", lessons: [{ id: "a" }, { id: "b" }, { id: "c" }] },
  { id: "s2", lessons: [{ id: "x" }, { id: "y" }] },
];

describe("undoLessonMove", () => {
  it("puts a reordered Section back in its old order", () => {
    expect(
      undoLessonMove(sections, {
        kind: "reorder",
        sectionId: "s1",
        lessonIds: ["c", "a", "b"],
      })
    ).toEqual([
      { kind: "reorder", sectionId: "s1", lessonIds: ["a", "b", "c"] },
    ]);
  });

  it("moves a Lesson back into its old Section, before the Lesson that followed it", () => {
    expect(
      undoLessonMove(sections, {
        kind: "move-to-section",
        lessonIds: ["b"],
        targetSectionId: "s2",
        beforeLessonId: "y",
      })
    ).toEqual([
      {
        kind: "move-to-section",
        lessonIds: ["b"],
        targetSectionId: "s1",
        beforeLessonId: "c",
      },
    ]);
  });

  it("moves the last Lesson of its old Section back to that Section's end", () => {
    expect(
      undoLessonMove(sections, {
        kind: "move-to-section",
        lessonIds: ["c"],
        targetSectionId: "s2",
        beforeLessonId: null,
      })
    ).toEqual([
      {
        kind: "move-to-section",
        lessonIds: ["c"],
        targetSectionId: "s1",
        beforeLessonId: null,
      },
    ]);
  });

  it("moves a bulk move's Lessons back last first, each before the Lesson that followed it", () => {
    expect(
      undoLessonMove(sections, {
        kind: "move-to-section",
        lessonIds: ["a", "b"],
        targetSectionId: "s2",
        beforeLessonId: null,
      })
    ).toEqual([
      {
        kind: "move-to-section",
        lessonIds: ["b"],
        targetSectionId: "s1",
        beforeLessonId: "c",
      },
      {
        kind: "move-to-section",
        lessonIds: ["a"],
        targetSectionId: "s1",
        beforeLessonId: "b",
      },
    ]);
  });
});
