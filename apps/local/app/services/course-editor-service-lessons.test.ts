/**
 * CourseEditorService Lesson Integration Tests
 *
 * Tests all 13 lesson event types against a real PGlite database.
 */

import { describe, it, expect } from "vitest";
import { Either, Schema } from "effect";
import { CourseEditorEventSchema } from "./course-editor-service.schemas";
import {
  setupEditorServiceTests,
  createCourseWithVersion,
  getLessons,
  getLessonById,
  createSectionWithLessons,
  editorService as es,
  testDb,
  schema,
} from "./course-editor-service-test-setup";

setupEditorServiceTests();

const svc = () => es;
const db = () => testDb;

describe("CourseEditorService — lessons", () => {
  describe("add-lesson", () => {
    it("creates a lesson in a section", async () => {
      const { version } = await createCourseWithVersion();
      const s = await svc().createSection(version.id, "Section A", 0);

      const result = await svc().addLesson(s.sectionId, "My Lesson");
      expect(result).toMatchObject({
        success: true,
        lessonId: expect.any(String),
      });

      const lessons = await getLessons(s.sectionId);
      expect(lessons).toHaveLength(1);
      expect(lessons[0]).toMatchObject({
        title: "My Lesson",
      });
    });

    it("lesson starts with authoringStatus todo", async () => {
      const { version } = await createCourseWithVersion();
      const s = await svc().createSection(version.id, "Section A", 0);
      const l = await svc().addLesson(s.sectionId, "My Lesson");
      const lesson = await getLessonById(l.lessonId);
      expect(lesson!.authoringStatus).toBe("todo");
    });

    it("creates multiple lessons with correct ordering", async () => {
      const { version } = await createCourseWithVersion();
      const s = await svc().createSection(version.id, "Section A", 0);

      await svc().addLesson(s.sectionId, "Lesson 1");
      await svc().addLesson(s.sectionId, "Lesson 2");
      await svc().addLesson(s.sectionId, "Lesson 3");

      const lessons = await getLessons(s.sectionId);
      expect(lessons).toHaveLength(3);
      expect(lessons.map((l) => l.title)).toEqual([
        "Lesson 1",
        "Lesson 2",
        "Lesson 3",
      ]);
    });
  });

  describe("create-real-lesson", () => {
    it("creates a real lesson in a section with a parseable path", async () => {
      const { version } = await createCourseWithVersion();
      const [section] = await db()
        .insert(schema.sections)
        .values({
          commitId: version.id,
          title: "01-introduction",
          order: 0,
        })
        .returning();

      const result = await svc().createLesson(section!.id, "Getting Started");
      expect(result).toMatchObject({
        success: true,
        lessonId: expect.any(String),
        path: expect.any(String),
      });

      const lessons = await getLessons(section!.id);
      expect(lessons).toHaveLength(1);
    });
  });

  describe("update-lesson-name", () => {
    it("renames a lesson slug", async () => {
      const { version } = await createCourseWithVersion();
      const s = await svc().createSection(version.id, "Section A", 0);
      const l = await svc().addLesson(s.sectionId, "Old Name");

      const result = await svc().updateLessonName(l.lessonId, "new-name", 0);
      expect(result).toMatchObject({ success: true, title: "new-name" });

      const lesson = await getLessonById(l.lessonId);
      expect(lesson!.title).toBe("new-name");
    });
  });

  describe("update-lesson-title", () => {
    it("updates the title and regenerates path slug", async () => {
      const { version } = await createCourseWithVersion();
      const s = await svc().createSection(version.id, "Section A", 0);
      const l = await svc().addLesson(s.sectionId, "Old Title");

      const result = await svc().updateLessonTitle(l.lessonId, "New Title", 0);
      expect(result).toMatchObject({ success: true, rev: 1 });

      const lesson = await getLessonById(l.lessonId);
      expect(lesson!.title).toBe("New Title");
    });
  });

  describe("update-lesson-priority", () => {
    it("stores the priority and answers with the new rev", async () => {
      const { version } = await createCourseWithVersion();
      const s = await svc().createSection(version.id, "Section A", 0);
      const l = await svc().addLesson(s.sectionId, "A Lesson");

      const result = await svc().updateLessonPriority(l.lessonId, 1, 0);
      expect(result).toMatchObject({ success: true, rev: 1 });

      const lesson = await getLessonById(l.lessonId);
      expect(lesson?.priority).toBe(1);
    });
  });

  describe("update-lesson-dependencies", () => {
    it("is refused as an unknown event, and the Lesson's row is untouched", async () => {
      const { version } = await createCourseWithVersion();
      const s = await svc().createSection(version.id, "Section A", 0);
      const first = await svc().addLesson(s.sectionId, "First");
      const second = await svc().addLesson(s.sectionId, "Second");
      const before = await getLessonById(second.lessonId);

      const decoded = Schema.decodeUnknownEither(CourseEditorEventSchema)({
        type: "update-lesson-dependencies",
        lessonId: second.lessonId,
        expectedRev: 0,
        dependencies: [first.lessonId],
      });

      expect(Either.isLeft(decoded)).toBe(true);
      expect(await getLessonById(second.lessonId)).toEqual(before);
    });
  });

  describe("delete-lesson", () => {
    it("soft-deletes a lesson (sets archived, not removed from DB)", async () => {
      const { version } = await createCourseWithVersion();
      const s = await svc().createSection(version.id, "Section A", 0);
      const l = await svc().addLesson(s.sectionId, "To Delete");

      await svc().deleteLesson(l.lessonId);
      expect(await getLessons(s.sectionId)).toHaveLength(0);

      const archived = await getLessonById(l.lessonId);
      expect(archived).toBeDefined();
      expect(archived!.archived).toBe(true);
    });

    describe("refusing while the Lesson has Videos (the Planning Diagram's Delete)", () => {
      const lessonWithVideo = async (videoArchived: boolean) => {
        const { version } = await createCourseWithVersion();
        const s = await svc().createSection(version.id, "Section A", 0);
        const l = await svc().addLesson(s.sectionId, "Has Videos");
        await db().insert(schema.videos).values({
          lessonId: l.lessonId,
          title: "A Video",
          originalFootagePath: "/f",
          archived: videoArchived,
        });
        return l.lessonId;
      };

      it("refuses, and leaves the Lesson live", async () => {
        const lessonId = await lessonWithVideo(false);

        await expect(
          svc().deleteLesson(lessonId, { refuseIfHasVideos: true })
        ).rejects.toThrow(
          "Has Videos has Videos, so it can't be deleted. Delete its Videos first."
        );
        expect((await getLessonById(lessonId))?.archived).toBe(false);
      });

      it("deletes it when its only Videos are archived", async () => {
        const lessonId = await lessonWithVideo(true);

        await svc().deleteLesson(lessonId, { refuseIfHasVideos: true });
        expect((await getLessonById(lessonId))?.archived).toBe(true);
      });

      it("still archives it without the flag (the course view's Archive)", async () => {
        const lessonId = await lessonWithVideo(false);

        await svc().deleteLesson(lessonId);
        expect((await getLessonById(lessonId))?.archived).toBe(true);
      });
    });
  });

  describe("reorder-lessons", () => {
    it("reorders lessons by updating order field", async () => {
      const { version } = await createCourseWithVersion();
      const s = await svc().createSection(version.id, "Section A", 0);
      const l1 = await svc().addLesson(s.sectionId, "Alpha");
      const l2 = await svc().addLesson(s.sectionId, "Beta");
      const l3 = await svc().addLesson(s.sectionId, "Gamma");

      await svc().reorderLessons(s.sectionId, [
        l3.lessonId,
        l2.lessonId,
        l1.lessonId,
      ]);

      const lessons = await getLessons(s.sectionId);
      expect(lessons.map((l) => l.title)).toEqual(["Gamma", "Beta", "Alpha"]);
    });
  });

  describe("move-lesson-to-section", () => {
    it("moves a lesson to another section", async () => {
      const { version } = await createCourseWithVersion();
      const s1 = await svc().createSection(version.id, "Section A", 0);
      const s2 = await svc().createSection(version.id, "Section B", 1);
      const l = await svc().addLesson(s1.sectionId, "My Lesson");

      await svc().moveLessonToSection(l.lessonId, s2.sectionId);

      expect(await getLessons(s1.sectionId)).toHaveLength(0);
      const target = await getLessons(s2.sectionId);
      expect(target).toHaveLength(1);
      expect(target[0]!.title).toBe("My Lesson");
    });

    it("renumbers remaining source lessons after a move", async () => {
      const { version } = await createCourseWithVersion();
      const { section: s1, lessons } = await createSectionWithLessons(
        version.id,
        "01-basics",
        0,
        [
          {
            title: "Alpha",
            order: 0,
          },
          {
            title: "Beta",
            order: 1,
          },
        ]
      );
      const { section: s2 } = await createSectionWithLessons(
        version.id,
        "02-advanced",
        1,
        []
      );

      await svc().moveLessonToSection(lessons[0]!.id, s2.id);

      const sourceLessons = await getLessons(s1.id);
      expect(sourceLessons[0]!.title).toBe("Beta");
    });
  });

  describe("set-lesson-authoring-status", () => {
    it("marks a todo lesson as done", async () => {
      const { version } = await createCourseWithVersion();
      const [section] = await db()
        .insert(schema.sections)
        .values({
          commitId: version.id,
          title: "01-introduction",
          order: 0,
        })
        .returning();

      const result = await svc().createLesson(section!.id, "Getting Started");
      expect((await getLessonById(result.lessonId))!.authoringStatus).toBe(
        "todo"
      );

      await svc().setLessonAuthoringStatus(result.lessonId, "done", 0);
      expect((await getLessonById(result.lessonId))!.authoringStatus).toBe(
        "done"
      );
    });

    it("marks a done lesson back to todo", async () => {
      const { version } = await createCourseWithVersion();
      const { lessons } = await createSectionWithLessons(
        version.id,
        "01-intro",
        0,
        [
          {
            title: "Lesson",
            order: 0,
          },
        ]
      );

      expect((await getLessonById(lessons[0]!.id))!.authoringStatus).toBe(
        "done"
      );

      await svc().setLessonAuthoringStatus(lessons[0]!.id, "todo", 0);
      expect((await getLessonById(lessons[0]!.id))!.authoringStatus).toBe(
        "todo"
      );
    });
  });
});
