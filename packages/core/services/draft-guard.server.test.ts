import { describe, expect, layer } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect } from "effect";
import { eq } from "drizzle-orm";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import { DrizzleService } from "./drizzle-service.server.js";
import * as schema from "../db/schema.js";
import type { DraftOrCommitState } from "../db/schema.js";
import {
  requireDraft,
  requireDraftForSection,
  requireDraftForSections,
  requireDraftForLesson,
  requireDraftForLessons,
  requireDraftForLearningGoal,
  requireDraftForVideo,
  requireDraftForClip,
  requireDraftForClips,
  requireDraftForChapter,
  requireDraftForChapters,
  requireDraftForClipWebLink,
} from "./draft-guard.server.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const getHasChanges = (versionId: string) =>
  Effect.promise(async () => {
    const [row] = await testDb
      .select({ hasChanges: schema.commits.hasChanges })
      .from(schema.commits)
      .where(eq(schema.commits.id, versionId));
    return row!.hasChanges;
  });

const makeCourse = () =>
  Effect.promise(async () => {
    const [course] = await testDb
      .insert(schema.courses)
      .values({ name: "Test Course" })
      .returning();
    return course!;
  });

const makeVersion = (
  repoId: string,
  commitState: DraftOrCommitState = "draft"
) =>
  Effect.promise(async () => {
    const [version] = await testDb
      .insert(schema.commits)
      .values({ repoId, name: "", commitState })
      .returning();
    return version!;
  });

const makeSection = (draftOrCommitId: string, order = 1) =>
  Effect.promise(async () => {
    const [section] = await testDb
      .insert(schema.sections)
      .values({ commitId: draftOrCommitId, title: "intro", order })
      .returning();
    return section!;
  });

const makeLesson = (sectionId: string, order = 1) =>
  Effect.promise(async () => {
    const [lesson] = await testDb
      .insert(schema.lessons)
      .values({ sectionId, order })
      .returning();
    return lesson!;
  });

const makeLearningGoal = (commitId: string, order = 1) =>
  Effect.promise(async () => {
    const [learningGoal] = await testDb
      .insert(schema.learningGoals)
      .values({ commitId, order })
      .returning();
    return learningGoal!;
  });

const makeVideo = (lessonId: string | null) =>
  Effect.promise(async () => {
    const [video] = await testDb
      .insert(schema.videos)
      .values({
        lessonId,
        title: "video",
        originalFootagePath: "footage.mp4",
      })
      .returning();
    return video!;
  });

const makeClip = (videoId: string, order = "1") =>
  Effect.promise(async () => {
    const [clip] = await testDb
      .insert(schema.clips)
      .values({
        videoId,
        videoFilename: "clip.mp4",
        sourceStartTime: 0,
        sourceEndTime: 1,
        order,
        text: "",
      })
      .returning();
    return clip!;
  });

const makeChapter = (videoId: string, order = "1") =>
  Effect.promise(async () => {
    const [chapter] = await testDb
      .insert(schema.chapters)
      .values({ videoId, name: "chapter", order })
      .returning();
    return chapter!;
  });

const makeClipWebLink = (clipId: string) =>
  Effect.promise(async () => {
    const [link] = await testDb
      .insert(schema.clipWebLinks)
      .values({ clipId, url: "https://example.com" })
      .returning();
    return link!;
  });

/** A course + Draft fixture, ready for a guard to be pointed at. */
const draftFixture = () =>
  Effect.gen(function* () {
    const course = yield* makeCourse();
    const version = yield* makeVersion(course.id, "draft");
    return { course, version };
  });

layer(ActingUser.test)((it) => {
  describe("requireDraft", () => {
    it.effect("marks the Draft as having changes", () =>
      Effect.gen(function* () {
        const { version } = yield* draftFixture();

        yield* requireDraft(testDb as any, version.id);

        expect(yield* getHasChanges(version.id)).toBe(true);
      })
    );

    it.effect("is idempotent once already marked", () =>
      Effect.gen(function* () {
        const { version } = yield* draftFixture();

        yield* requireDraft(testDb as any, version.id);
        yield* requireDraft(testDb as any, version.id);

        expect(yield* getHasChanges(version.id)).toBe(true);
      })
    );

    it.effect(
      "rejects a Commit with a Publish in progress and leaves it unmarked",
      () =>
        Effect.gen(function* () {
          const course = yield* makeCourse();
          const version = yield* makeVersion(course.id, "publishing");

          const result = yield* requireDraft(testDb as any, version.id).pipe(
            Effect.either
          );

          expect(result._tag).toBe("Left");
          expect(yield* getHasChanges(version.id)).toBe(false);
        })
    );

    it.effect("rejects a Published Commit and leaves it unmarked", () =>
      Effect.gen(function* () {
        const course = yield* makeCourse();
        const version = yield* makeVersion(course.id, "published");

        const result = yield* requireDraft(testDb as any, version.id).pipe(
          Effect.either
        );

        expect(result._tag).toBe("Left");
        expect(yield* getHasChanges(version.id)).toBe(false);
      })
    );

    it.effect(
      "passes through silently for a version id that does not exist",
      () =>
        Effect.gen(function* () {
          const result = yield* requireDraft(
            testDb as any,
            "missing-version"
          ).pipe(Effect.either);

          expect(result._tag).toBe("Right");
        })
    );
  });

  describe("requireDraftForSection(s)", () => {
    it.effect("marks the section's owning Draft", () =>
      Effect.gen(function* () {
        const { version } = yield* draftFixture();
        const section = yield* makeSection(version.id);

        yield* requireDraftForSection(testDb as any, section.id);

        expect(yield* getHasChanges(version.id)).toBe(true);
      })
    );

    it.effect("passes through for a section id that does not exist", () =>
      Effect.gen(function* () {
        const result = yield* requireDraftForSection(
          testDb as any,
          "missing-section"
        ).pipe(Effect.either);

        expect(result._tag).toBe("Right");
      })
    );

    it.effect("marks every distinct owning version in a batch", () =>
      Effect.gen(function* () {
        const courseA = yield* makeCourse();
        const versionA = yield* makeVersion(courseA.id, "draft");
        const sectionA = yield* makeSection(versionA.id);

        const courseB = yield* makeCourse();
        const versionB = yield* makeVersion(courseB.id, "draft");
        const sectionB = yield* makeSection(versionB.id);

        yield* requireDraftForSections(testDb as any, [
          sectionA.id,
          sectionB.id,
        ]);

        expect(yield* getHasChanges(versionA.id)).toBe(true);
        expect(yield* getHasChanges(versionB.id)).toBe(true);
      })
    );

    it.effect("no-ops for an empty batch", () =>
      Effect.gen(function* () {
        const result = yield* requireDraftForSections(testDb as any, []).pipe(
          Effect.either
        );

        expect(result._tag).toBe("Right");
      })
    );
  });

  describe("requireDraftForLesson(s)", () => {
    it.effect("marks the lesson's owning Draft", () =>
      Effect.gen(function* () {
        const { version } = yield* draftFixture();
        const section = yield* makeSection(version.id);
        const lesson = yield* makeLesson(section.id);

        yield* requireDraftForLesson(testDb as any, lesson.id);

        expect(yield* getHasChanges(version.id)).toBe(true);
      })
    );

    it.effect("passes through for a lesson id that does not exist", () =>
      Effect.gen(function* () {
        const result = yield* requireDraftForLesson(
          testDb as any,
          "missing-lesson"
        ).pipe(Effect.either);

        expect(result._tag).toBe("Right");
      })
    );

    it.effect("rejects when one lesson in a batch belongs to a Commit", () =>
      Effect.gen(function* () {
        const { version: draftVersion } = yield* draftFixture();
        const draftSection = yield* makeSection(draftVersion.id);
        const draftLesson = yield* makeLesson(draftSection.id);

        const course = yield* makeCourse();
        const publishedVersion = yield* makeVersion(course.id, "published");
        const publishedSection = yield* makeSection(publishedVersion.id);
        const publishedLesson = yield* makeLesson(publishedSection.id);

        const result = yield* requireDraftForLessons(testDb as any, [
          draftLesson.id,
          publishedLesson.id,
        ]).pipe(Effect.either);

        expect(result._tag).toBe("Left");
      })
    );
  });

  describe("requireDraftForLearningGoal", () => {
    it.effect("marks the learning goal's owning Draft", () =>
      Effect.gen(function* () {
        const { version } = yield* draftFixture();
        const learningGoal = yield* makeLearningGoal(version.id);

        yield* requireDraftForLearningGoal(testDb as any, learningGoal.id);

        expect(yield* getHasChanges(version.id)).toBe(true);
      })
    );

    it.effect("passes through for a learning goal id that does not exist", () =>
      Effect.gen(function* () {
        const result = yield* requireDraftForLearningGoal(
          testDb as any,
          "missing-learning-goal"
        ).pipe(Effect.either);

        expect(result._tag).toBe("Right");
      })
    );

    it.effect(
      "rejects a goal made before migration 0060, with no owner, through its Section",
      () =>
        Effect.gen(function* () {
          const course = yield* makeCourse();
          const publishedVersion = yield* makeVersion(course.id, "published");
          const section = yield* makeSection(publishedVersion.id);
          const legacyGoal = yield* Effect.promise(async () => {
            const [goal] = await testDb
              .insert(schema.learningGoals)
              .values({ sectionId: section.id, order: 1 })
              .returning({ id: schema.learningGoals.id });
            return goal;
          });

          const result = yield* requireDraftForLearningGoal(
            DrizzleService.make(testDb),
            legacyGoal?.id ?? ""
          ).pipe(Effect.either);

          expect(result._tag).toBe("Left");
        })
    );

    it.effect("rejects when the owning version is not a Draft", () =>
      Effect.gen(function* () {
        const course = yield* makeCourse();
        const publishedVersion = yield* makeVersion(course.id, "published");
        const learningGoal = yield* makeLearningGoal(publishedVersion.id);

        const result = yield* requireDraftForLearningGoal(
          testDb as any,
          learningGoal.id
        ).pipe(Effect.either);

        expect(result._tag).toBe("Left");
      })
    );
  });

  describe("requireDraftForVideo", () => {
    it.effect("marks the video's owning Draft (via its lesson)", () =>
      Effect.gen(function* () {
        const { version } = yield* draftFixture();
        const section = yield* makeSection(version.id);
        const lesson = yield* makeLesson(section.id);
        const video = yield* makeVideo(lesson.id);

        yield* requireDraftForVideo(testDb as any, video.id);

        expect(yield* getHasChanges(version.id)).toBe(true);
      })
    );

    it.effect("passes through for a standalone video (no lesson)", () =>
      Effect.gen(function* () {
        const video = yield* makeVideo(null);

        const result = yield* requireDraftForVideo(
          testDb as any,
          video.id
        ).pipe(Effect.either);

        expect(result._tag).toBe("Right");
      })
    );
  });

  describe("requireDraftForClip(s)", () => {
    it.effect("marks the clip's owning Draft (via its video)", () =>
      Effect.gen(function* () {
        const { version } = yield* draftFixture();
        const section = yield* makeSection(version.id);
        const lesson = yield* makeLesson(section.id);
        const video = yield* makeVideo(lesson.id);
        const clip = yield* makeClip(video.id);

        yield* requireDraftForClip(testDb as any, clip.id);

        expect(yield* getHasChanges(version.id)).toBe(true);
      })
    );

    it.effect("marks every distinct owning version for a batch of clips", () =>
      Effect.gen(function* () {
        const courseA = yield* makeCourse();
        const versionA = yield* makeVersion(courseA.id, "draft");
        const sectionA = yield* makeSection(versionA.id);
        const lessonA = yield* makeLesson(sectionA.id);
        const videoA = yield* makeVideo(lessonA.id);
        const clipA = yield* makeClip(videoA.id);

        const courseB = yield* makeCourse();
        const versionB = yield* makeVersion(courseB.id, "draft");
        const sectionB = yield* makeSection(versionB.id);
        const lessonB = yield* makeLesson(sectionB.id);
        const videoB = yield* makeVideo(lessonB.id);
        const clipB = yield* makeClip(videoB.id);

        yield* requireDraftForClips(testDb as any, [clipA.id, clipB.id]);

        expect(yield* getHasChanges(versionA.id)).toBe(true);
        expect(yield* getHasChanges(versionB.id)).toBe(true);
      })
    );
  });

  describe("requireDraftForChapter(s)", () => {
    it.effect("marks the chapter's owning Draft (via its video)", () =>
      Effect.gen(function* () {
        const { version } = yield* draftFixture();
        const section = yield* makeSection(version.id);
        const lesson = yield* makeLesson(section.id);
        const video = yield* makeVideo(lesson.id);
        const chapter = yield* makeChapter(video.id);

        yield* requireDraftForChapter(testDb as any, chapter.id);

        expect(yield* getHasChanges(version.id)).toBe(true);
      })
    );

    it.effect(
      "marks every distinct owning version for a batch of chapters",
      () =>
        Effect.gen(function* () {
          const courseA = yield* makeCourse();
          const versionA = yield* makeVersion(courseA.id, "draft");
          const sectionA = yield* makeSection(versionA.id);
          const lessonA = yield* makeLesson(sectionA.id);
          const videoA = yield* makeVideo(lessonA.id);
          const chapterA = yield* makeChapter(videoA.id);

          const courseB = yield* makeCourse();
          const versionB = yield* makeVersion(courseB.id, "draft");
          const sectionB = yield* makeSection(versionB.id);
          const lessonB = yield* makeLesson(sectionB.id);
          const videoB = yield* makeVideo(lessonB.id);
          const chapterB = yield* makeChapter(videoB.id);

          yield* requireDraftForChapters(testDb as any, [
            chapterA.id,
            chapterB.id,
          ]);

          expect(yield* getHasChanges(versionA.id)).toBe(true);
          expect(yield* getHasChanges(versionB.id)).toBe(true);
        })
    );
  });

  describe("requireDraftForClipWebLink", () => {
    it.effect("marks the link's owning Draft (via its clip and video)", () =>
      Effect.gen(function* () {
        const { version } = yield* draftFixture();
        const section = yield* makeSection(version.id);
        const lesson = yield* makeLesson(section.id);
        const video = yield* makeVideo(lesson.id);
        const clip = yield* makeClip(video.id);
        const link = yield* makeClipWebLink(clip.id);

        yield* requireDraftForClipWebLink(testDb as any, link.id);

        expect(yield* getHasChanges(version.id)).toBe(true);
      })
    );

    it.effect("passes through for a link id that does not exist", () =>
      Effect.gen(function* () {
        const result = yield* requireDraftForClipWebLink(
          testDb as any,
          "missing-link"
        ).pipe(Effect.either);

        expect(result._tag).toBe("Right");
      })
    );
  });

  describe("transactional atomicity of the flip", () => {
    it("rolls back an already-flipped version when a later guard in the same transaction rejects", async () => {
      const course = await testDb
        .insert(schema.courses)
        .values({ name: "Test Course" })
        .returning()
        .then((r) => r[0]!);

      const draftVersion = await testDb
        .insert(schema.commits)
        .values({ repoId: course.id, name: "", commitState: "draft" })
        .returning()
        .then((r) => r[0]!);
      const draftSection = await testDb
        .insert(schema.sections)
        .values({ commitId: draftVersion.id, title: "intro", order: 1 })
        .returning()
        .then((r) => r[0]!);
      const draftLesson = await testDb
        .insert(schema.lessons)
        .values({ sectionId: draftSection.id, order: 1 })
        .returning()
        .then((r) => r[0]!);

      const publishedVersion = await testDb
        .insert(schema.commits)
        .values({ repoId: course.id, name: "v1", commitState: "published" })
        .returning()
        .then((r) => r[0]!);
      const publishedSection = await testDb
        .insert(schema.sections)
        .values({
          commitId: publishedVersion.id,
          title: "intro",
          order: 1,
        })
        .returning()
        .then((r) => r[0]!);
      const publishedLesson = await testDb
        .insert(schema.lessons)
        .values({ sectionId: publishedSection.id, order: 1 })
        .returning()
        .then((r) => r[0]!);

      // Composed explicitly as two sequential SINGULAR guard calls, draft
      // first, rather than one requireDraftForLessons([draftLesson,
      // publishedLesson]) batch call: the batch resolves its distinct owning
      // versions via `db.query.lessons.findMany` with no ORDER BY, so which
      // lesson it visits first is unspecified. Sequencing it explicitly here
      // still exercises the exact code both share (lockAndAssertDraft) while
      // guaranteeing the draft's flip actually lands before the rejection —
      // otherwise this test could pass vacuously (nothing ever flipped, so
      // "unflipped after rollback" proves nothing) depending on row order.
      await expect(
        testDb.transaction(async (tx) =>
          Effect.runPromise(
            Effect.gen(function* () {
              yield* requireDraftForLesson(tx as any, draftLesson.id);
              yield* requireDraftForLesson(tx as any, publishedLesson.id);
            }).pipe(Effect.provide(ActingUser.test))
          )
        )
      ).rejects.toBeTruthy();

      const [row] = await testDb
        .select({ hasChanges: schema.commits.hasChanges })
        .from(schema.commits)
        .where(eq(schema.commits.id, draftVersion.id));
      expect(row!.hasChanges).toBe(false);
    });
  });
});
