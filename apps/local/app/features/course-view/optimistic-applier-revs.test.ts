import { describe, it, expect } from "vitest";
import { applyOptimisticEvent } from "./optimistic-applier";
import type { CourseEditorEvent } from "@/services/course-editor-service";
import {
  makeLesson,
  makeSection,
  makeLoaderData,
} from "./optimistic-applier-test-helpers";

const loaderData = () =>
  makeLoaderData([
    makeSection({ rev: 4 }, [
      makeLesson({ rev: 7 }),
      makeLesson({ id: "lesson-2", path: "02-next", order: 1, rev: 2 }),
    ]),
  ]);

const section = (data: ReturnType<typeof loaderData>) =>
  data.selectedCourse?.sections[0];

const lesson = (data: ReturnType<typeof loaderData>, index: number) =>
  section(data)?.lessons[index];

describe("an in-flight save shows the Rev it lands at", () => {
  it("a Lesson save carries the next Rev, so the tab's next save expects it", () => {
    const event: CourseEditorEvent = {
      type: "update-lesson-icon",
      lessonId: "lesson-1",
      expectedRev: 7,
      icon: "code",
    };

    const result = applyOptimisticEvent(loaderData(), event);

    expect(lesson(result, 0)?.rev).toBe(8);
  });

  it("two saves in flight on one Lesson stack", () => {
    const first: CourseEditorEvent = {
      type: "update-lesson-title",
      lessonId: "lesson-1",
      expectedRev: 7,
      title: "New",
    };
    const second: CourseEditorEvent = {
      type: "update-lesson-priority",
      lessonId: "lesson-1",
      expectedRev: 8,
      priority: 1,
    };

    const result = applyOptimisticEvent(
      applyOptimisticEvent(loaderData(), first),
      second
    );

    expect(lesson(result, 0)?.rev).toBe(9);
  });

  it("a Section save carries the next Rev", () => {
    const event: CourseEditorEvent = {
      type: "update-section-description",
      sectionId: "section-1",
      expectedRev: 4,
      description: "About",
    };

    expect(section(applyOptimisticEvent(loaderData(), event))?.rev).toBe(5);
  });

  it("a reorder leaves every Rev alone", () => {
    const event: CourseEditorEvent = {
      type: "reorder-lessons",
      sectionId: "section-1",
      lessonIds: ["lesson-2", "lesson-1"],
    };

    const result = applyOptimisticEvent(loaderData(), event);

    expect(
      result.selectedCourse?.sections[0]?.lessons.map((l) => l.rev)
    ).toEqual([2, 7]);
    expect(section(result)?.rev).toBe(4);
  });
});
