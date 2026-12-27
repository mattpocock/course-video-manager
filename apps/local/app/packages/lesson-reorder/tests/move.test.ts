import { describe, expect, it } from "vitest";
import { resolveLessonMove } from "../index";

const sections = [
  {
    id: "s1",
    lessons: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }, { id: "e" }],
  },
  { id: "s2", lessons: [{ id: "x" }, { id: "y" }] },
];

describe("resolveLessonMove", () => {
  it("gives a reorder with the Section's new Lesson ids for a drop within the Section", () => {
    expect(
      resolveLessonMove({
        sections,
        lessonId: "c",
        drop: { targetSectionId: "s1", beforeLessonId: "a" },
        bulkLessonIds: null,
      })
    ).toEqual({
      kind: "reorder",
      sectionId: "s1",
      lessonIds: ["c", "a", "b", "d", "e"],
    });
  });

  it("gives a move to the target Section at the drop anchor for a drop in another Section", () => {
    expect(
      resolveLessonMove({
        sections,
        lessonId: "c",
        drop: { targetSectionId: "s2", beforeLessonId: "y" },
        bulkLessonIds: null,
      })
    ).toEqual({
      kind: "move-to-section",
      lessonIds: ["c"],
      targetSectionId: "s2",
      beforeLessonId: "y",
    });
  });

  it("reorders a bulk selection as one block within its Section", () => {
    expect(
      resolveLessonMove({
        sections,
        lessonId: "c",
        drop: { targetSectionId: "s1", beforeLessonId: "e" },
        bulkLessonIds: new Set(["a", "c"]),
      })
    ).toEqual({
      kind: "reorder",
      sectionId: "s1",
      lessonIds: ["b", "d", "a", "c", "e"],
    });
  });

  it("moves a bulk selection to another Section in its source order", () => {
    expect(
      resolveLessonMove({
        sections,
        lessonId: "a",
        drop: { targetSectionId: "s2", beforeLessonId: null },
        bulkLessonIds: new Set(["d", "a"]),
      })
    ).toEqual({
      kind: "move-to-section",
      lessonIds: ["a", "d"],
      targetSectionId: "s2",
      beforeLessonId: null,
    });
  });

  it("gives nothing for a drop that leaves the Section's order unchanged", () => {
    expect(
      resolveLessonMove({
        sections,
        lessonId: "a",
        drop: { targetSectionId: "s1", beforeLessonId: "b" },
        bulkLessonIds: null,
      })
    ).toBeNull();
  });

  it("gives nothing for a bulk drop that leaves the block where it is", () => {
    expect(
      resolveLessonMove({
        sections,
        lessonId: "b",
        drop: { targetSectionId: "s1", beforeLessonId: "d" },
        bulkLessonIds: new Set(["b", "c"]),
      })
    ).toBeNull();
  });

  it("gives nothing for a Lesson in no Section", () => {
    expect(
      resolveLessonMove({
        sections,
        lessonId: "unknown",
        drop: { targetSectionId: "s2", beforeLessonId: null },
        bulkLessonIds: null,
      })
    ).toBeNull();
  });
});
