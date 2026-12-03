import { describe, it, expect } from "vitest";
import { applyOptimisticEvent } from "./optimistic-applier";
import type { CourseEditorEvent } from "@/services/course-editor-service";
import {
  makeLesson,
  makeSection,
  makeLoaderData,
} from "./optimistic-applier-test-helpers";

describe("applyOptimisticEvent", () => {
  describe("update-lesson-icon", () => {
    it("patches the icon for the matching lesson", () => {
      const loaderData = makeLoaderData();
      const event: CourseEditorEvent = {
        type: "update-lesson-icon",
        expectedRev: 0,
        lessonId: "lesson-1",
        icon: "code",
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(result.selectedCourse!.sections[0]!.lessons[0]!.icon).toBe("code");
    });

    it("does not mutate the original loaderData", () => {
      const loaderData = makeLoaderData();
      const event: CourseEditorEvent = {
        type: "update-lesson-icon",
        expectedRev: 0,
        lessonId: "lesson-1",
        icon: "discussion",
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(result).not.toBe(loaderData);
      expect(result.selectedCourse).not.toBe(loaderData.selectedCourse);
      expect(loaderData.selectedCourse!.sections[0]!.lessons[0]!.icon).toBe(
        "watch"
      );
    });

    it("returns loaderData unchanged when lesson is not found", () => {
      const loaderData = makeLoaderData();
      const event: CourseEditorEvent = {
        type: "update-lesson-icon",
        expectedRev: 0,
        lessonId: "nonexistent",
        icon: "code",
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(result).toBe(loaderData);
    });

    it("finds the lesson across multiple sections", () => {
      const lesson2 = makeLesson({ id: "lesson-2", icon: "watch" });
      const section2 = makeSection({ id: "section-2" }, [lesson2]);
      const loaderData = makeLoaderData([makeSection(), section2]);

      const event: CourseEditorEvent = {
        type: "update-lesson-icon",
        expectedRev: 0,
        lessonId: "lesson-2",
        icon: "discussion",
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(result.selectedCourse!.sections[1]!.lessons[0]!.icon).toBe(
        "discussion"
      );
      expect(result.selectedCourse!.sections[0]!.lessons[0]!.icon).toBe(
        "watch"
      );
    });
  });

  describe("update-section-name", () => {
    it("patches the path for the matching section", () => {
      const loaderData = makeLoaderData();
      const event: CourseEditorEvent = {
        type: "update-section-name",
        expectedRev: 0,
        sectionId: "section-1",
        title: "basics",
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(result.selectedCourse!.sections[0]!.path).toBe("basics");
    });

    it("returns loaderData unchanged when section is not found", () => {
      const loaderData = makeLoaderData();
      const event: CourseEditorEvent = {
        type: "update-section-name",
        expectedRev: 0,
        sectionId: "nonexistent",
        title: "basics",
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(result).toBe(loaderData);
    });

    it("handles a section path without numeric prefix", () => {
      const sectionNoPrefix = makeSection({
        id: "s-noprefix",
        path: "My Section",
      });
      const loaderData = makeLoaderData([sectionNoPrefix]);
      const event: CourseEditorEvent = {
        type: "update-section-name",
        expectedRev: 0,
        sectionId: "s-noprefix",
        title: "Renamed Section",
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(result.selectedCourse!.sections[0]!.path).toBe("renamed-section");
    });

    it("ignores whatever the section's previous path happened to be", () => {
      const section = makeSection({ id: "section-1", path: "01.03-advanced" });
      const loaderData = makeLoaderData([section]);
      const event: CourseEditorEvent = {
        type: "update-section-name",
        expectedRev: 0,
        sectionId: "section-1",
        title: "expert",
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(result.selectedCourse!.sections[0]!.path).toBe("expert");
    });

    it("does not mutate the original loaderData", () => {
      const loaderData = makeLoaderData();
      const event: CourseEditorEvent = {
        type: "update-section-name",
        expectedRev: 0,
        sectionId: "section-1",
        title: "renamed",
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(result).not.toBe(loaderData);
      expect(result.selectedCourse).not.toBe(loaderData.selectedCourse);
      expect(loaderData.selectedCourse!.sections[0]!.path).toBe(
        "01-fundamentals"
      );
    });
  });

  describe("update-section-description", () => {
    it("patches the description for the matching section", () => {
      const loaderData = makeLoaderData();
      const event: CourseEditorEvent = {
        type: "update-section-description",
        expectedRev: 0,
        sectionId: "section-1",
        description: "A new description",
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(result.selectedCourse!.sections[0]!.description).toBe(
        "A new description"
      );
    });
  });

  describe("update-lesson-name", () => {
    it("patches the path for the matching lesson", () => {
      const loaderData = makeLoaderData();
      const event: CourseEditorEvent = {
        type: "update-lesson-name",
        expectedRev: 0,
        lessonId: "lesson-1",
        newSlug: "getting-started",
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(result.selectedCourse!.sections[0]!.lessons[0]!.path).toBe(
        "getting-started"
      );
    });

    it("returns loaderData unchanged when lesson is not found", () => {
      const loaderData = makeLoaderData();
      const event: CourseEditorEvent = {
        type: "update-lesson-name",
        expectedRev: 0,
        lessonId: "nonexistent",
        newSlug: "getting-started",
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(result).toBe(loaderData);
    });

    it("ignores whatever the lesson's previous path happened to be", () => {
      const lesson = makeLesson({ id: "lesson-1", path: "01.03-intro" });
      const loaderData = makeLoaderData([makeSection({}, [lesson])]);
      const event: CourseEditorEvent = {
        type: "update-lesson-name",
        expectedRev: 0,
        lessonId: "lesson-1",
        newSlug: "overview",
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(result.selectedCourse!.sections[0]!.lessons[0]!.path).toBe(
        "overview"
      );
    });
  });

  describe("update-lesson-title", () => {
    it("patches the title for the matching lesson", () => {
      const loaderData = makeLoaderData();
      const event: CourseEditorEvent = {
        type: "update-lesson-title",
        expectedRev: 0,
        lessonId: "lesson-1",
        title: "New Title",
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(result.selectedCourse!.sections[0]!.lessons[0]!.title).toBe(
        "New Title"
      );
    });
  });

  describe("update-lesson-description", () => {
    it("patches the description for the matching lesson", () => {
      const loaderData = makeLoaderData();
      const event: CourseEditorEvent = {
        type: "update-lesson-description",
        expectedRev: 0,
        lessonId: "lesson-1",
        description: "A detailed description",
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(result.selectedCourse!.sections[0]!.lessons[0]!.description).toBe(
        "A detailed description"
      );
    });
  });

  describe("update-lesson-priority", () => {
    it("patches the priority for the matching lesson", () => {
      const loaderData = makeLoaderData();
      const event: CourseEditorEvent = {
        type: "update-lesson-priority",
        expectedRev: 0,
        lessonId: "lesson-1",
        priority: 1,
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(result.selectedCourse!.sections[0]!.lessons[0]!.priority).toBe(1);
    });
  });

  describe("update-lesson-dependencies", () => {
    it("patches the dependencies for the matching lesson", () => {
      const loaderData = makeLoaderData();
      const event: CourseEditorEvent = {
        type: "update-lesson-dependencies",
        expectedRev: 0,
        lessonId: "lesson-1",
        dependencies: ["dep-1", "dep-2"],
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(
        result.selectedCourse!.sections[0]!.lessons[0]!.dependencies
      ).toEqual(["dep-1", "dep-2"]);
    });
  });

  describe("set-lesson-authoring-status", () => {
    it("patches the authoringStatus for the matching lesson", () => {
      const loaderData = makeLoaderData();
      const event: CourseEditorEvent = {
        type: "set-lesson-authoring-status",
        expectedRev: 0,
        lessonId: "lesson-1",
        status: "done",
      };

      const result = applyOptimisticEvent(loaderData, event);

      expect(
        result.selectedCourse!.sections[0]!.lessons[0]!.authoringStatus
      ).toBe("done");
    });
  });
});
