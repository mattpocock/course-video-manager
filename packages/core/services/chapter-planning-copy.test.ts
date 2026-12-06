import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { eq } from "drizzle-orm";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { copyVideoImpl } from "./db-video-operations.copy.server.js";
import { makeDuplicateCourse } from "./db-course-duplicate.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";

let testDb: TestDb;
let commitLayer: Layer.Layer<CommitOperationsService>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  commitLayer = CommitOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const db = () => DrizzleService.make(testDb);

const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected a row");
  return row;
};

const pair = <T>(rows: readonly T[]): [T, T] => {
  const [first, second] = rows;
  if (first === undefined || second === undefined) {
    throw new Error("expected two rows");
  }
  return [first, second];
};

async function seedPlannedVideo() {
  const course = only(
    await testDb.insert(schema.courses).values({ name: "Course" }).returning()
  );
  const version = only(
    await testDb
      .insert(schema.courseVersions)
      .values({ repoId: course.id, name: "v1" })
      .returning()
  );
  const section = only(
    await testDb
      .insert(schema.sections)
      .values({ repoVersionId: version.id, title: "Section", order: 1 })
      .returning()
  );
  const goal = only(
    await testDb
      .insert(schema.learningGoals)
      .values({ repoVersionId: version.id, title: "Goal", order: 1 })
      .returning()
  );
  const lesson = only(
    await testDb
      .insert(schema.lessons)
      .values({ sectionId: section.id, title: "Lesson", order: 1 })
      .returning()
  );
  const video = only(
    await testDb
      .insert(schema.videos)
      .values({
        lessonId: lesson.id,
        title: "video.mp4",
        originalFootagePath: "/footage/video.mp4",
        setupInstructions: "- [ ] Open the editor",
      })
      .returning()
  );
  const [intro, dropped] = pair(
    await testDb
      .insert(schema.chapters)
      .values([
        { videoId: video.id, name: "Intro", order: "a0" },
        { videoId: video.id, name: "Dropped", order: "a1", archived: true },
      ])
      .returning()
  );
  await testDb
    .insert(schema.chapterLearningGoals)
    .values({ chapterId: intro.id, learningGoalId: goal.id });
  await testDb.insert(schema.clipMockups).values([
    {
      videoId: video.id,
      chapterId: intro.id,
      line: "In the Intro",
      imagePath: "a.png",
      order: "a0",
    },
    {
      videoId: video.id,
      chapterId: dropped.id,
      line: "In an archived Chapter",
      imagePath: "b.png",
      order: "a1",
    },
  ]);
  await testDb
    .insert(schema.clipMockupComments)
    .values({ videoId: video.id, chapterId: intro.id, body: "Film first" });
  return { course, video };
}

const planOf = async (videoId: string) => {
  const chapters = await testDb.query.chapters.findMany({
    where: eq(schema.chapters.videoId, videoId),
    with: {
      chapterLearningGoals: { with: { learningGoal: true } },
    },
  });
  const chapterName = (id: string | null) =>
    chapters.find((chapter) => chapter.id === id)?.name ?? null;
  const video = only(
    await testDb
      .select()
      .from(schema.videos)
      .where(eq(schema.videos.id, videoId))
  );
  const clipMockups = await testDb
    .select()
    .from(schema.clipMockups)
    .where(eq(schema.clipMockups.videoId, videoId));
  const comments = await testDb
    .select()
    .from(schema.clipMockupComments)
    .where(eq(schema.clipMockupComments.videoId, videoId));
  return {
    setupInstructions: video.setupInstructions,
    chapters: chapters
      .filter((chapter) => !chapter.archived)
      .map((chapter) => ({
        name: chapter.name,
        rev: chapter.rev,
        goals: chapter.chapterLearningGoals.map(
          (link) => link.learningGoal.title
        ),
      })),
    clipMockups: clipMockups
      .map((clipMockup) => ({
        line: clipMockup.line,
        chapter: chapterName(clipMockup.chapterId),
      }))
      .sort((a, b) => a.line.localeCompare(b.line)),
    comments: comments.map((comment) => ({
      body: comment.body,
      chapter: chapterName(comment.chapterId),
    })),
    chapterIds: new Set(chapters.map((chapter) => chapter.id)),
    goalIds: new Set(
      chapters.flatMap((chapter) =>
        chapter.chapterLearningGoals.map((link) => link.learningGoalId)
      )
    ),
  };
};

const COPIED_PLAN = {
  setupInstructions: "- [ ] Open the editor",
  chapters: [{ name: "Intro", rev: 0, goals: ["Goal"] }],
  clipMockups: [{ line: "In the Intro", chapter: "Intro" }],
  comments: [{ body: "Film first", chapter: "Intro" }],
};

const videoIn = async (versionId: string) => {
  const sections = await testDb.query.sections.findMany({
    where: eq(schema.sections.repoVersionId, versionId),
    with: { lessons: { with: { videos: true } } },
  });
  return only(only(only(sections).lessons).videos).id;
};

describe("Chapter-based planning in a copy", () => {
  it("a Commit re-points each Chapter key and Learning Goal link at the copies", async () => {
    const { course, video } = await seedPlannedVideo();
    await testDb
      .update(schema.chapters)
      .set({ rev: 4 })
      .where(eq(schema.chapters.videoId, video.id));

    const { commit } = await Effect.runPromise(
      Effect.gen(function* () {
        const commits = yield* CommitOperationsService;
        return yield* commits.commitDraft({
          courseId: course.id,
          name: "v1",
          description: "",
        });
      }).pipe(Effect.provide(commitLayer))
    );

    const source = await planOf(video.id);
    const copy = await planOf(await videoIn(commit.id));
    expect(copy).toMatchObject(COPIED_PLAN);
    expect([...copy.chapterIds].some((id) => source.chapterIds.has(id))).toBe(
      false
    );
    expect([...copy.goalIds].some((id) => source.goalIds.has(id))).toBe(false);
  });

  it("a duplicated Course re-points each Chapter key and Learning Goal link at the copies", async () => {
    const { course, video } = await seedPlannedVideo();

    const { version } = await Effect.runPromise(
      makeDuplicateCourse(db())({ sourceCourseId: course.id, name: "Copy" })
    );

    const source = await planOf(video.id);
    const copy = await planOf(await videoIn(version.id));
    expect(copy).toMatchObject(COPIED_PLAN);
    expect([...copy.chapterIds].some((id) => source.chapterIds.has(id))).toBe(
      false
    );
    expect([...copy.goalIds].some((id) => source.goalIds.has(id))).toBe(false);
  });

  it("a duplicated Video re-points each Chapter key at the copied Chapters, serving the same Goals", async () => {
    const { video } = await seedPlannedVideo();

    const copyId = await Effect.runPromise(
      copyVideoImpl(db(), {
        sourceVideoId: video.id,
        newTitle: "Copy",
        copyClips: true,
        copyBeats: true,
        copyScript: true,
        renameOld: true,
      })
    );

    const source = await planOf(video.id);
    const copy = await planOf(copyId);
    expect(copy).toMatchObject({
      ...COPIED_PLAN,
      clipMockups: [
        { line: "In an archived Chapter", chapter: null },
        { line: "In the Intro", chapter: "Intro" },
      ],
    });
    expect([...copy.chapterIds].some((id) => source.chapterIds.has(id))).toBe(
      false
    );
    expect(copy.goalIds).toEqual(source.goalIds);
  });

  it("a Video duplicated without its Clips copies only the Chapters holding its Clip Mockups", async () => {
    const { video } = await seedPlannedVideo();

    const copyId = await Effect.runPromise(
      copyVideoImpl(db(), {
        sourceVideoId: video.id,
        newTitle: "Copy",
        copyClips: false,
        copyBeats: false,
        copyScript: false,
        renameOld: true,
      })
    );

    expect(await planOf(copyId)).toMatchObject({
      chapters: [{ name: "Intro", goals: ["Goal"] }],
      clipMockups: [
        { line: "In an archived Chapter", chapter: null },
        { line: "In the Intro", chapter: "Intro" },
      ],
      comments: [{ body: "Film first", chapter: "Intro" }],
    });
  });
});
