import { describe, it, expect } from "vitest";
import {
  setupEditorServiceTests,
  createCourseWithVersion,
  createSectionWithLessons,
  getLessonById,
  getSections,
  editorService,
  testDb,
  schema,
} from "./course-editor-service-test-setup";
import type { CourseEditorService } from "./course-editor-service";
import { eq } from "drizzle-orm";

setupEditorServiceTests();

const seed = async () => {
  const { version } = await createCourseWithVersion();
  const { section, lessons } = await createSectionWithLessons(
    version.id,
    "01-intro",
    0,
    [{ title: "Lesson", order: 0 }]
  );
  const [lesson] = lessons;
  if (lesson === undefined) throw new Error("no lesson seeded");
  return { versionId: version.id, sectionId: section.id, lessonId: lesson.id };
};

type Ids = Awaited<ReturnType<typeof seed>>;

interface LessonSave {
  name: string;
  save: (
    svc: CourseEditorService,
    lessonId: string,
    expectedRev: number
  ) => Promise<unknown>;
}

const LESSON_SAVES: LessonSave[] = [
  {
    name: "update-lesson-name",
    save: (svc, id, rev) => svc.updateLessonName(id, "renamed", rev),
  },
  {
    name: "update-lesson-title",
    save: (svc, id, rev) => svc.updateLessonTitle(id, "Renamed", rev),
  },
  {
    name: "update-lesson-description",
    save: (svc, id, rev) => svc.updateLessonDescription(id, "about", rev),
  },
  {
    name: "update-lesson-icon",
    save: (svc, id, rev) => svc.updateLessonIcon(id, "code", rev),
  },
  {
    name: "update-lesson-priority",
    save: (svc, id, rev) => svc.updateLessonPriority(id, 1, rev),
  },
  {
    name: "update-lesson-dependencies",
    save: (svc, id, rev) => svc.updateLessonDependencies(id, [], rev),
  },
  {
    name: "set-lesson-authoring-status",
    save: (svc, id, rev) => svc.setLessonAuthoringStatus(id, "todo", rev),
  },
];

const lessonRev = async (ids: Ids) => (await getLessonById(ids.lessonId))?.rev;

const sectionRow = async (ids: Ids) =>
  (await getSections(ids.versionId)).find((s) => s.id === ids.sectionId);

describe("course editor saves check the Rev", () => {
  describe.each(LESSON_SAVES)("$name", ({ save }) => {
    it("lands at the Rev the tab saw, and bumps it", async () => {
      const ids = await seed();

      await save(editorService, ids.lessonId, 0);

      expect(await lessonRev(ids)).toBe(1);
    });

    it("is refused as a Stale Write when the Lesson moved on", async () => {
      const ids = await seed();
      await testDb
        .update(schema.lessons)
        .set({ rev: 3 })
        .where(eq(schema.lessons.id, ids.lessonId));
      const before = await getLessonById(ids.lessonId);

      await expect(save(editorService, ids.lessonId, 2)).rejects.toThrow(
        "This Lesson changed elsewhere. Reload to see the latest."
      );

      expect(await getLessonById(ids.lessonId)).toEqual(before);
    });
  });

  it("update-section-name is refused when stale and lands when fresh", async () => {
    const ids = await seed();

    await expect(
      editorService.updateSectionName(ids.sectionId, "Stale", 1)
    ).rejects.toThrow("This Section changed elsewhere");
    expect((await sectionRow(ids))?.title).toBe("intro");

    await editorService.updateSectionName(ids.sectionId, "Fresh", 0);
    expect(await sectionRow(ids)).toMatchObject({ title: "Fresh", rev: 1 });
  });

  it("update-section-description is refused when stale and lands when fresh", async () => {
    const ids = await seed();

    await expect(
      editorService.updateSectionDescription(ids.sectionId, "Stale", 1)
    ).rejects.toThrow("This Section changed elsewhere");

    await editorService.updateSectionDescription(ids.sectionId, "Fresh", 0);
    expect(await sectionRow(ids)).toMatchObject({
      description: "Fresh",
      rev: 1,
    });
  });
});

const seedBeat = async () => {
  const ids = await seed();
  const [video] = await testDb
    .insert(schema.videos)
    .values({
      lessonId: ids.lessonId,
      title: "video.mp4",
      originalFootagePath: "/tmp/video.mp4",
    })
    .returning();
  if (video === undefined) throw new Error("no video seeded");
  const [beat] = await testDb
    .insert(schema.beats)
    .values({ videoId: video.id, order: "a0" })
    .returning();
  if (beat === undefined) throw new Error("no beat seeded");
  return { ...ids, videoId: video.id, beatId: beat.id };
};

const beatRow = async (beatId: string) =>
  testDb.query.beats.findFirst({ where: eq(schema.beats.id, beatId) });

interface BeatSave {
  name: string;
  save: (
    svc: CourseEditorService,
    beatId: string,
    expectedRev: number
  ) => Promise<unknown>;
}

const BEAT_SAVES: BeatSave[] = [
  {
    name: "rename-beat",
    save: (svc, id, rev) => svc.renameBeat(id, "Closures", rev),
  },
  {
    name: "update-beat-description",
    save: (svc, id, rev) => svc.setBeatDescription(id, "a note", rev),
  },
  {
    name: "set-beat-kind",
    save: (svc, id, rev) => svc.setBeatKind(id, "quest", rev),
  },
  {
    name: "set-beat-learning-goals",
    save: (svc, id, rev) => svc.setBeatLearningGoals(id, [], rev),
  },
];

describe("Beat saves check the Rev", () => {
  describe.each(BEAT_SAVES)("$name", ({ save }) => {
    it("lands at the Rev the tab saw, and bumps it", async () => {
      const { beatId } = await seedBeat();

      await save(editorService, beatId, 0);

      expect((await beatRow(beatId))?.rev).toBe(1);
    });

    it("is refused as a Stale Write when the Beat moved on", async () => {
      const { beatId } = await seedBeat();
      await testDb
        .update(schema.beats)
        .set({ rev: 3 })
        .where(eq(schema.beats.id, beatId));
      const before = await beatRow(beatId);

      await expect(save(editorService, beatId, 2)).rejects.toThrow(
        "This Beat changed elsewhere. Reload to see the latest."
      );

      expect(await beatRow(beatId)).toEqual(before);
    });
  });

  it("move-beat and delete-beat leave the Rev alone", async () => {
    const { beatId, videoId } = await seedBeat();

    await editorService.moveBeat(beatId, videoId, null);
    await editorService.deleteBeat(beatId);

    expect((await beatRow(beatId))?.rev).toBe(0);
  });
});
