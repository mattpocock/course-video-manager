import { describe, it, expect } from "vitest";
import { Effect } from "effect";
import { CoursePublishService } from "@/services/course-publish-service";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";
import {
  chapters as chaptersTable,
  clipMockups,
  videos as videosTable,
} from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  ANNOUNCE_NOTHING,
  type PlaceholderFloor,
} from "@/packages/course-json";
import {
  setupPublishServiceTests,
  setupPublishableCourse as setup,
  testDb,
  landDraft,
} from "./course-publish-service-test-setup";

setupPublishServiceTests();

const ANNOUNCE_P2: PlaceholderFloor = 2;

const giveAnimatic = async (videoId: string, archivedFlags: boolean[]) => {
  const chapter = await testDb.query.chapters.findFirst({
    where: eq(chaptersTable.videoId, videoId),
  });
  if (chapter === undefined) throw new Error("the seeded Video has no Chapter");
  await testDb.insert(clipMockups).values(
    archivedFlags.map((archived, index) => ({
      videoId,
      chapterId: chapter.id,
      line: `line ${index}`,
      imagePath: `${index}.png`,
      order: `a${index}`,
      archived,
    }))
  );
};

const publish = (
  courseId: string,
  versionName: string,
  placeholderFloor: PlaceholderFloor = ANNOUNCE_NOTHING
) =>
  Effect.gen(function* () {
    const svc = yield* CoursePublishService;
    return yield* svc.publish({
      courseId,
      commitId: yield* landDraft(courseId, versionName, "d"),
      includeTodoLessons: true,
      placeholderFloor,
    });
  });

describe("Publish Readiness — active Clip Mockups", () => {
  it("names a shipping Video with active Clip Mockups, counting only the active ones", async () => {
    const { version, video, run } = await setup();
    await giveAnimatic(video.id, [false, false, true]);

    const readiness = await run(
      Effect.flatMap(CoursePublishService, (svc) =>
        svc.validatePublishability(version.id)
      )
    );

    expect(readiness.withTodo.activeClipMockupVideos).toEqual([
      { id: video.id, title: "intro/welcome/Problem", clipMockupCount: 2 },
    ]);
  });

  it("is empty when no shipping Video has an active Clip Mockup", async () => {
    const { version, video, run } = await setup();
    await giveAnimatic(video.id, [true]);

    const readiness = await run(
      Effect.flatMap(CoursePublishService, (svc) =>
        svc.validatePublishability(version.id)
      )
    );

    expect(readiness.withTodo.activeClipMockupVideos).toEqual([]);
  });
});

describe("Publish — refuses while an Animatic remains", () => {
  it("refuses, naming the Video, and proceeds once its Animatic is cleared", async () => {
    const { course, video, run } = await setup();
    await giveAnimatic(video.id, [false, false]);

    const refused = await run(publish(course.id, "v1.0.0").pipe(Effect.flip));

    expect(refused).toMatchObject({
      _tag: "PublishValidationError",
      activeClipMockupVideos: [
        { title: "intro/welcome/Problem", clipMockupCount: 2 },
      ],
    });

    await run(
      Effect.flatMap(ClipMockupOperationsService, (ops) =>
        ops.clearAnimatic(video.id)
      )
    );
    const result = await run(publish(course.id, "v1.0.1"));

    expect(result).toHaveProperty("commitId");
  });

  it("does not gate a Placeholder Lesson's Clip Mockups", async () => {
    const { course, version, videos, run, unfilm } = await setup({
      videoCount: 2,
    });
    const [placeholderVideo] = videos;
    if (placeholderVideo === undefined) throw new Error("no seeded Video");
    await unfilm(placeholderVideo.id);
    await giveAnimatic(placeholderVideo.id, [false]);

    const readiness = await run(
      Effect.flatMap(CoursePublishService, (svc) =>
        svc.validatePublishability(version.id, ANNOUNCE_P2)
      )
    );
    expect(readiness.withTodo.placeholderLessons).toHaveLength(1);
    expect(readiness.withTodo.activeClipMockupVideos).toEqual([]);

    const result = await run(publish(course.id, "v1.0.0", ANNOUNCE_P2));

    expect(result).toHaveProperty("commitId");
  });

  it("does not gate a withheld Lesson's Clip Mockups", async () => {
    const { course, version, videos, run, unfilm } = await setup({
      videoCount: 2,
    });
    const [withheldVideo] = videos;
    if (withheldVideo === undefined) throw new Error("no seeded Video");
    await unfilm(withheldVideo.id);
    await giveAnimatic(withheldVideo.id, [false]);

    const readiness = await run(
      Effect.flatMap(CoursePublishService, (svc) =>
        svc.validatePublishability(version.id, ANNOUNCE_NOTHING)
      )
    );
    expect(readiness.withTodo.placeholderLessons).toEqual([]);
    expect(readiness.withTodo.activeClipMockupVideos).toEqual([]);

    const result = await run(publish(course.id, "v1.0.0"));

    expect(result).toHaveProperty("commitId");
  });

  it("does not gate a Short's Clip Mockups", async () => {
    const { course, version, run } = await setup();
    const [short] = await testDb
      .insert(videosTable)
      .values({ title: "A Short", originalFootagePath: "/s", format: "short" })
      .returning();
    if (short === undefined) throw new Error("no Short inserted");
    await testDb
      .insert(chaptersTable)
      .values({ videoId: short.id, name: "Hook", order: "a0" });
    await giveAnimatic(short.id, [false]);

    const readiness = await run(
      Effect.flatMap(CoursePublishService, (svc) =>
        svc.validatePublishability(version.id)
      )
    );
    expect(readiness.withTodo.activeClipMockupVideos).toEqual([]);

    const result = await run(publish(course.id, "v1.0.0"));

    expect(result).toHaveProperty("commitId");
  });
});
