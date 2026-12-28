import { onFixtureBranch } from "../test-utils/fixture-branch.js";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { ActingUser } from "./acting-user.js";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";
import { toDate } from "../features/time/clock.js";

let testDb: TestDb;
let testLayer: Layer.Layer<CommitOperationsService>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
  testLayer = CommitOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, testDb as any))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const commit = (repoId: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const versionOps = yield* CommitOperationsService;
      return yield* onFixtureBranch(
        versionOps.commitDraft({
          courseId: repoId,
          name: "v1",
          description: "",
        })
      );
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

/**
 * A Draft with Learning Goals served by Chapters, and whose Clip has
 * Web Links, Transcript Words and an Overlay — everything the copy once dropped.
 */
async function draftWithChildren() {
  const [course] = await testDb
    .insert(schema.courses)
    .values({ name: "Course" })
    .returning();
  const [version] = await testDb
    .insert(schema.commits)
    .values({ repoId: course!.id, name: "v1" })
    .returning();
  const [section] = await testDb
    .insert(schema.sections)
    .values({ commitId: version!.id, title: "Section", order: 1 })
    .returning();
  const [goal, deletedGoal] = await testDb
    .insert(schema.learningGoals)
    .values([
      {
        commitId: version!.id,
        title: "Knows what a Chapter is",
        description: "and why it groups Clips",
        priority: 1,
        order: 2,
      },
      {
        commitId: version!.id,
        title: "Deleted goal",
        order: 3,
        archived: true,
      },
    ])
    .returning();
  const [lesson] = await testDb
    .insert(schema.lessons)
    .values({ sectionId: section!.id, title: "Lesson", order: 1 })
    .returning();
  const [video] = await testDb
    .insert(schema.videos)
    .values({ lessonId: lesson!.id, title: "v.mp4", originalFootagePath: "/f" })
    .returning();
  const [chapter, deletedChapter] = await testDb
    .insert(schema.chapters)
    .values([
      { videoId: video!.id, name: "Intro", order: "a0" },
      {
        videoId: video!.id,
        name: "Deleted chapter",
        order: "a1",
        archived: true,
      },
    ])
    .returning();
  await testDb.insert(schema.chapterLearningGoals).values([
    { chapterId: chapter!.id, learningGoalId: goal!.id },
    { chapterId: deletedChapter!.id, learningGoalId: goal!.id },
  ]);
  const [clip] = await testDb
    .insert(schema.clips)
    .values({
      videoId: video!.id,
      videoFilename: "take.mp4",
      sourceStartTime: 0,
      sourceEndTime: 5,
      order: "a0",
      text: "hello world",
    })
    .returning();
  await testDb.insert(schema.clipWebLinks).values({
    clipId: clip!.id,
    url: "https://example.com/docs",
    title: "Docs",
    capturedAt: toDate("2026-01-01T00:00:00Z"),
  });
  await testDb.insert(schema.clipTranscriptWords).values([
    { clipId: clip!.id, start: 0.1, end: 0.4, text: "hello" },
    { clipId: clip!.id, start: 0.5, end: 0.9, text: "world" },
  ]);
  await testDb.insert(schema.overlays).values({
    clipId: clip!.id,
    at: 1.25,
    durationInSeconds: 3,
    kind: "bulletPanel",
    disableEnterAnimation: true,
    title: "Three things",
    description: "",
    bullets: [{ icon: "check", text: "One", revealAt: 0 }],
  });
  await testDb
    .insert(schema.videoPosts)
    .values({ videoId: video!.id, platform: "youtube", remoteId: "abc" });
  return { course: course!, version: version!, goal: goal!, deletedGoal };
}

describe("Commit — the Commit keeps every child row", () => {
  it("carries the Draft's live Learning Goals into the Commit", async () => {
    const { course, goal } = await draftWithChildren();

    const result = await commit(course.id);

    const copied = await testDb.query.learningGoals.findMany({
      where: (g, { eq }) => eq(g.commitId, result.commit.id),
    });
    expect(copied).toEqual([
      expect.objectContaining({
        title: goal.title,
        description: goal.description,
        priority: goal.priority,
        order: goal.order,
        archived: false,
      }),
    ]);
    expect(copied[0]!.id).not.toBe(goal.id);
  });

  it("re-points each live Chapter's Learning Goal link at the new Chapter and new Goal", async () => {
    const { course } = await draftWithChildren();

    const result = await commit(course.id);

    const newVideo = await testDb.query.videos.findFirst({
      where: (v, { eq }) => eq(v.id, result.videoIdMappings[0]!.newVideoId),
      with: { chapters: { with: { chapterLearningGoals: true } } },
    });
    const copied = await testDb.query.learningGoals.findMany({
      where: (g, { eq }) => eq(g.commitId, result.commit.id),
    });
    expect(newVideo!.chapters).toHaveLength(1);
    expect(newVideo!.chapters[0]!.chapterLearningGoals).toEqual([
      {
        chapterId: newVideo!.chapters[0]!.id,
        learningGoalId: copied[0]!.id,
      },
    ]);
  });

  it("carries each Clip's Web Links, Transcript Words and Overlays", async () => {
    const { course } = await draftWithChildren();

    const result = await commit(course.id);

    const newVideo = await testDb.query.videos.findFirst({
      where: (v, { eq }) => eq(v.id, result.videoIdMappings[0]!.newVideoId),
      with: {
        clips: {
          with: { webLinks: true, transcriptWords: true, overlays: true },
        },
        videoPosts: true,
      },
    });
    const newClip = newVideo!.clips[0]!;
    expect(newClip.webLinks).toMatchObject([
      {
        clipId: newClip.id,
        url: "https://example.com/docs",
        title: "Docs",
        capturedAt: toDate("2026-01-01T00:00:00Z"),
      },
    ]);
    expect(
      newClip.transcriptWords
        .toSorted((a, b) => a.start - b.start)
        .map((w) => [w.start, w.end, w.text])
    ).toEqual([
      [0.1, 0.4, "hello"],
      [0.5, 0.9, "world"],
    ]);
    expect(newClip.overlays).toMatchObject([
      {
        clipId: newClip.id,
        at: 1.25,
        durationInSeconds: 3,
        kind: "bulletPanel",
        disableEnterAnimation: true,
        disableExitAnimation: false,
        title: "Three things",
        bullets: [{ icon: "check", text: "One", revealAt: 0 }],
      },
    ]);
    // A Video Post records where THAT Video row was posted; the copy never was.
    expect(newVideo!.videoPosts).toEqual([]);
  });
});
