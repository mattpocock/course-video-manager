import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { VideoOperationsService } from "./db-video-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
let testLayer: Layer.Layer<VideoOperationsService>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;

  testLayer = VideoOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, testDb as any))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const buildCourseFixture = async (
  sections: Array<{
    title: string;
    order: number;
    lessons: Array<{
      title: string;
      order: number;
      videos: Array<{ title: string; archived?: boolean }>;
    }>;
  }>
) => {
  const [course] = await testDb
    .insert(schema.courses)
    .values({ name: "Test Course" })
    .returning();

  const [version] = await testDb
    .insert(schema.commits)
    .values({ repoId: course!.id, name: "v1" })
    .returning();

  const allVideos: Array<{ id: string; title: string; lessonId: string }> = [];

  for (const sectionDef of sections) {
    const [section] = await testDb
      .insert(schema.sections)
      .values({
        commitId: version!.id,
        title: sectionDef.title,
        order: sectionDef.order,
      })
      .returning();

    for (const lessonDef of sectionDef.lessons) {
      const [lesson] = await testDb
        .insert(schema.lessons)
        .values({
          sectionId: section!.id,
          title: lessonDef.title,
          order: lessonDef.order,
          authoringStatus: "done",
        })
        .returning();

      for (const videoDef of lessonDef.videos) {
        const [video] = await testDb
          .insert(schema.videos)
          .values({
            lessonId: lesson!.id,
            title: videoDef.title,
            originalFootagePath: videoDef.title,
            archived: videoDef.archived ?? false,
          })
          .returning();

        allVideos.push({
          id: video!.id,
          title: video!.title,
          lessonId: lesson!.id,
        });
      }
    }
  }

  return { courseId: course!.id, versionId: version!.id, videos: allVideos };
};

describe("getNextVideoId / getPreviousVideoId", () => {
  describe("standalone video", () => {
    it.effect("returns null for next when video has no lesson", () =>
      Effect.gen(function* () {
        const vOps = yield* VideoOperationsService;
        const video = yield* vOps.createStandaloneVideo({
          title: "standalone.mp4",
          format: "landscape",
        });
        const fetched = yield* vOps.getVideoWithClipsById(video.id);

        const nextId = yield* vOps.getNextVideoId(fetched);
        expect(nextId).toBeNull();
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
    );

    it.effect("returns null for previous when video has no lesson", () =>
      Effect.gen(function* () {
        const vOps = yield* VideoOperationsService;
        const video = yield* vOps.createStandaloneVideo({
          title: "standalone.mp4",
          format: "landscape",
        });
        const fetched = yield* vOps.getVideoWithClipsById(video.id);

        const prevId = yield* vOps.getPreviousVideoId(fetched);
        expect(prevId).toBeNull();
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
    );
  });

  describe("same lesson navigation", () => {
    it.effect("returns next video in same lesson sorted by title", () =>
      Effect.gen(function* () {
        const vOps = yield* VideoOperationsService;
        const fixture = yield* Effect.promise(() =>
          buildCourseFixture([
            {
              title: "section-01",
              order: 1,
              lessons: [
                {
                  title: "Lesson 1",
                  order: 1,
                  videos: [
                    { title: "a.mp4" },
                    { title: "b.mp4" },
                    { title: "c.mp4" },
                  ],
                },
              ],
            },
          ])
        );

        const videoB = fixture.videos.find((v) => v.title === "b.mp4")!;
        const videoC = fixture.videos.find((v) => v.title === "c.mp4")!;
        const fetched = yield* vOps.getVideoWithClipsById(videoB.id);

        const nextId = yield* vOps.getNextVideoId(fetched);
        expect(nextId).toBe(videoC.id);
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
    );

    it.effect("returns previous video in same lesson sorted by title", () =>
      Effect.gen(function* () {
        const vOps = yield* VideoOperationsService;
        const fixture = yield* Effect.promise(() =>
          buildCourseFixture([
            {
              title: "section-01",
              order: 1,
              lessons: [
                {
                  title: "Lesson 1",
                  order: 1,
                  videos: [
                    { title: "a.mp4" },
                    { title: "b.mp4" },
                    { title: "c.mp4" },
                  ],
                },
              ],
            },
          ])
        );

        const videoA = fixture.videos.find((v) => v.title === "a.mp4")!;
        const videoB = fixture.videos.find((v) => v.title === "b.mp4")!;
        const fetched = yield* vOps.getVideoWithClipsById(videoB.id);

        const prevId = yield* vOps.getPreviousVideoId(fetched);
        expect(prevId).toBe(videoA.id);
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
    );
  });

  describe("cross-lesson navigation", () => {
    it.effect(
      "next returns first video of next lesson when at end of current lesson",
      () =>
        Effect.gen(function* () {
          const vOps = yield* VideoOperationsService;
          const fixture = yield* Effect.promise(() =>
            buildCourseFixture([
              {
                title: "section-01",
                order: 1,
                lessons: [
                  {
                    title: "Lesson 1",
                    order: 1,
                    videos: [{ title: "a.mp4" }],
                  },
                  {
                    title: "Lesson 2",
                    order: 2,
                    videos: [{ title: "b.mp4" }],
                  },
                ],
              },
            ])
          );

          const videoA = fixture.videos.find((v) => v.title === "a.mp4")!;
          const videoB = fixture.videos.find((v) => v.title === "b.mp4")!;
          const fetched = yield* vOps.getVideoWithClipsById(videoA.id);

          const nextId = yield* vOps.getNextVideoId(fetched);
          expect(nextId).toBe(videoB.id);
        }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
    );

    it.effect(
      "previous returns last video of previous lesson when at start of current lesson",
      () =>
        Effect.gen(function* () {
          const vOps = yield* VideoOperationsService;
          const fixture = yield* Effect.promise(() =>
            buildCourseFixture([
              {
                title: "section-01",
                order: 1,
                lessons: [
                  {
                    title: "Lesson 1",
                    order: 1,
                    videos: [{ title: "a.mp4" }, { title: "b.mp4" }],
                  },
                  {
                    title: "Lesson 2",
                    order: 2,
                    videos: [{ title: "c.mp4" }],
                  },
                ],
              },
            ])
          );

          const videoB = fixture.videos.find((v) => v.title === "b.mp4")!;
          const videoC = fixture.videos.find((v) => v.title === "c.mp4")!;
          const fetched = yield* vOps.getVideoWithClipsById(videoC.id);

          const prevId = yield* vOps.getPreviousVideoId(fetched);
          expect(prevId).toBe(videoB.id);
        }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
    );

    it.effect("navigates through all lessons regardless of origin", () =>
      Effect.gen(function* () {
        const vOps = yield* VideoOperationsService;
        const fixture = yield* Effect.promise(() =>
          buildCourseFixture([
            {
              title: "section-01",
              order: 1,
              lessons: [
                {
                  title: "Lesson 1",
                  order: 1,
                  videos: [{ title: "a.mp4" }],
                },
                {
                  title: "Middle Lesson",
                  order: 2,
                  videos: [{ title: "middle.mp4" }],
                },
                {
                  title: "Lesson 3",
                  order: 3,
                  videos: [{ title: "b.mp4" }],
                },
              ],
            },
          ])
        );

        const videoA = fixture.videos.find((v) => v.title === "a.mp4")!;
        const videoMiddle = fixture.videos.find(
          (v) => v.title === "middle.mp4"
        )!;
        const fetched = yield* vOps.getVideoWithClipsById(videoA.id);

        const nextId = yield* vOps.getNextVideoId(fetched);
        expect(nextId).toBe(videoMiddle.id);
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
    );

    it.effect("crosses section boundaries", () =>
      Effect.gen(function* () {
        const vOps = yield* VideoOperationsService;
        const fixture = yield* Effect.promise(() =>
          buildCourseFixture([
            {
              title: "section-01",
              order: 1,
              lessons: [
                {
                  title: "Lesson 1",
                  order: 1,
                  videos: [{ title: "a.mp4" }],
                },
              ],
            },
            {
              title: "section-02",
              order: 2,
              lessons: [
                {
                  title: "Lesson 2",
                  order: 1,
                  videos: [{ title: "b.mp4" }],
                },
              ],
            },
          ])
        );

        const videoA = fixture.videos.find((v) => v.title === "a.mp4")!;
        const videoB = fixture.videos.find((v) => v.title === "b.mp4")!;

        // Next from last video of section 1 → first video of section 2
        const fetchedA = yield* vOps.getVideoWithClipsById(videoA.id);
        const nextId = yield* vOps.getNextVideoId(fetchedA);
        expect(nextId).toBe(videoB.id);

        // Previous from first video of section 2 → last video of section 1
        const fetchedB = yield* vOps.getVideoWithClipsById(videoB.id);
        const prevId = yield* vOps.getPreviousVideoId(fetchedB);
        expect(prevId).toBe(videoA.id);
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
    );

    it.effect("returns null for next at last video in course", () =>
      Effect.gen(function* () {
        const vOps = yield* VideoOperationsService;
        const fixture = yield* Effect.promise(() =>
          buildCourseFixture([
            {
              title: "section-01",
              order: 1,
              lessons: [
                {
                  title: "Lesson 1",
                  order: 1,
                  videos: [{ title: "a.mp4" }],
                },
              ],
            },
          ])
        );

        const videoA = fixture.videos.find((v) => v.title === "a.mp4")!;
        const fetched = yield* vOps.getVideoWithClipsById(videoA.id);

        const nextId = yield* vOps.getNextVideoId(fetched);
        expect(nextId).toBeNull();
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
    );

    it.effect("returns null for previous at first video in course", () =>
      Effect.gen(function* () {
        const vOps = yield* VideoOperationsService;
        const fixture = yield* Effect.promise(() =>
          buildCourseFixture([
            {
              title: "section-01",
              order: 1,
              lessons: [
                {
                  title: "Lesson 1",
                  order: 1,
                  videos: [{ title: "a.mp4" }],
                },
              ],
            },
          ])
        );

        const videoA = fixture.videos.find((v) => v.title === "a.mp4")!;
        const fetched = yield* vOps.getVideoWithClipsById(videoA.id);

        const prevId = yield* vOps.getPreviousVideoId(fetched);
        expect(prevId).toBeNull();
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
    );

    it.effect("skips archived videos in next lesson", () =>
      Effect.gen(function* () {
        const vOps = yield* VideoOperationsService;
        const fixture = yield* Effect.promise(() =>
          buildCourseFixture([
            {
              title: "section-01",
              order: 1,
              lessons: [
                {
                  title: "Lesson 1",
                  order: 1,
                  videos: [{ title: "a.mp4" }],
                },
                {
                  title: "Lesson 2 (all archived)",
                  order: 2,
                  videos: [{ title: "b.mp4", archived: true }],
                },
                {
                  title: "Lesson 3",
                  order: 3,
                  videos: [{ title: "c.mp4" }],
                },
              ],
            },
          ])
        );

        const videoA = fixture.videos.find((v) => v.title === "a.mp4")!;
        const videoC = fixture.videos.find((v) => v.title === "c.mp4")!;
        const fetched = yield* vOps.getVideoWithClipsById(videoA.id);

        const nextId = yield* vOps.getNextVideoId(fetched);
        expect(nextId).toBe(videoC.id);
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
    );
  });
});

describe("getNextLessonWithoutVideo", () => {
  it.effect("returns null for standalone video (no lesson)", () =>
    Effect.gen(function* () {
      const vOps = yield* VideoOperationsService;
      const video = yield* vOps.createStandaloneVideo({
        title: "standalone.mp4",
        format: "landscape",
      });
      const fetched = yield* vOps.getVideoWithClipsById(video.id);

      const result = yield* vOps.getNextLessonWithoutVideo(fetched);
      expect(result).toBeNull();
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("returns next lesson in same section that has no videos", () =>
    Effect.gen(function* () {
      const vOps = yield* VideoOperationsService;
      const fixture = yield* Effect.promise(() =>
        buildCourseFixture([
          {
            title: "section-01",
            order: 1,
            lessons: [
              {
                title: "Lesson 1",
                order: 1,
                videos: [{ title: "a.mp4" }],
              },
              {
                title: "Lesson 2 (empty)",
                order: 2,
                videos: [],
              },
            ],
          },
        ])
      );

      const videoA = fixture.videos.find((v) => v.title === "a.mp4")!;
      const fetched = yield* vOps.getVideoWithClipsById(videoA.id);

      const result = yield* vOps.getNextLessonWithoutVideo(fetched);
      expect(result).not.toBeNull();
      expect(result!.lessonTitle).toBe("Lesson 2 (empty)");
      expect(result!.sectionPath).toBe("section-01");
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("returns null when all subsequent lessons have videos", () =>
    Effect.gen(function* () {
      const vOps = yield* VideoOperationsService;
      const fixture = yield* Effect.promise(() =>
        buildCourseFixture([
          {
            title: "section-01",
            order: 1,
            lessons: [
              {
                title: "Lesson 1",
                order: 1,
                videos: [{ title: "a.mp4" }],
              },
              {
                title: "Lesson 2",
                order: 2,
                videos: [{ title: "b.mp4" }],
              },
            ],
          },
        ])
      );

      const videoA = fixture.videos.find((v) => v.title === "a.mp4")!;
      const fetched = yield* vOps.getVideoWithClipsById(videoA.id);

      const result = yield* vOps.getNextLessonWithoutVideo(fetched);
      expect(result).toBeNull();
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("finds empty lesson in a subsequent section", () =>
    Effect.gen(function* () {
      const vOps = yield* VideoOperationsService;
      const fixture = yield* Effect.promise(() =>
        buildCourseFixture([
          {
            title: "section-01",
            order: 1,
            lessons: [
              {
                title: "Lesson 1",
                order: 1,
                videos: [{ title: "a.mp4" }],
              },
            ],
          },
          {
            title: "section-02",
            order: 2,
            lessons: [
              {
                title: "Lesson 2",
                order: 1,
                videos: [{ title: "b.mp4" }],
              },
              {
                title: "Lesson 3 (empty)",
                order: 2,
                videos: [],
              },
            ],
          },
        ])
      );

      const videoA = fixture.videos.find((v) => v.title === "a.mp4")!;
      const fetched = yield* vOps.getVideoWithClipsById(videoA.id);

      const result = yield* vOps.getNextLessonWithoutVideo(fetched);
      expect(result).not.toBeNull();
      expect(result!.lessonTitle).toBe("Lesson 3 (empty)");
      expect(result!.sectionPath).toBe("section-02");
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect(
    "returns null when current video is in the last lesson and it has videos",
    () =>
      Effect.gen(function* () {
        const vOps = yield* VideoOperationsService;
        const fixture = yield* Effect.promise(() =>
          buildCourseFixture([
            {
              title: "section-01",
              order: 1,
              lessons: [
                {
                  title: "Lesson 1",
                  order: 1,
                  videos: [{ title: "a.mp4" }],
                },
              ],
            },
          ])
        );

        const videoA = fixture.videos.find((v) => v.title === "a.mp4")!;
        const fetched = yield* vOps.getVideoWithClipsById(videoA.id);

        const result = yield* vOps.getNextLessonWithoutVideo(fetched);
        expect(result).toBeNull();
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("skips lessons with videos to find first empty one", () =>
    Effect.gen(function* () {
      const vOps = yield* VideoOperationsService;
      const fixture = yield* Effect.promise(() =>
        buildCourseFixture([
          {
            title: "section-01",
            order: 1,
            lessons: [
              {
                title: "Lesson 1",
                order: 1,
                videos: [{ title: "a.mp4" }],
              },
              {
                title: "Lesson 2",
                order: 2,
                videos: [{ title: "b.mp4" }],
              },
              {
                title: "Lesson 3 (empty)",
                order: 3,
                videos: [],
              },
            ],
          },
        ])
      );

      const videoA = fixture.videos.find((v) => v.title === "a.mp4")!;
      const fetched = yield* vOps.getVideoWithClipsById(videoA.id);

      const result = yield* vOps.getNextLessonWithoutVideo(fetched);
      expect(result).not.toBeNull();
      expect(result!.lessonTitle).toBe("Lesson 3 (empty)");
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("treats lesson with only archived videos as having no videos", () =>
    Effect.gen(function* () {
      const vOps = yield* VideoOperationsService;
      const fixture = yield* Effect.promise(() =>
        buildCourseFixture([
          {
            title: "section-01",
            order: 1,
            lessons: [
              {
                title: "Lesson 1",
                order: 1,
                videos: [{ title: "a.mp4" }],
              },
              {
                title: "Lesson 2 (all archived)",
                order: 2,
                videos: [{ title: "b.mp4", archived: true }],
              },
            ],
          },
        ])
      );

      const videoA = fixture.videos.find((v) => v.title === "a.mp4")!;
      const fetched = yield* vOps.getVideoWithClipsById(videoA.id);

      const result = yield* vOps.getNextLessonWithoutVideo(fetched);
      expect(result).not.toBeNull();
      expect(result!.lessonTitle).toBe("Lesson 2 (all archived)");
      expect(result!.sectionPath).toBe("section-01");
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );
});
