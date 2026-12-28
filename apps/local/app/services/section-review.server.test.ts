import { BranchBarService } from "@cvm/core/services/branch-bar.server";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Effect, Layer } from "effect";
import * as schema from "@/db/schema";
import { segmentFrames } from "@/features/animatic/animatic-timeline";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { ClipMockupCommentOperationsService } from "@/services/db-clip-mockup-comment-operations.server";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { loadSectionReview } from "./section-review.server";
import { ActingUser } from "@cvm/core/services/acting-user";

let testDb: TestDb;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const services = Layer.mergeAll(
  BranchBarService.Default,
  ActingUser.test,
  ClipMockupCommentOperationsService.Default,
  ClipMockupOperationsService.Default,
  ClipOperationsService.Default,
  CourseOperationsService.Default,
  VideoOperationsService.Default
);

const run = <A, E>(
  effect: Effect.Effect<A, E, Layer.Layer.Success<typeof services>>
) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        services.pipe(
          Layer.provide(
            Layer.succeed(DrizzleService, DrizzleService.make(testDb))
          )
        )
      )
    )
  );

const review = (videoId: string) => run(loadSectionReview(videoId));

const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("insert returned no row");
  return row;
};

const seedSection = async () => {
  const course = only(
    await testDb.insert(schema.courses).values({ name: "Course" }).returning()
  );
  const draft = only(
    await testDb
      .insert(schema.commits)
      .values({ repoId: course.id, name: "" })
      .returning()
  );
  const section = only(
    await testDb
      .insert(schema.sections)
      .values({ commitId: draft.id, order: 1, title: "Section" })
      .returning()
  );
  const addVideo = async (
    order: number,
    content: { mockupSeconds: number[]; clipSeconds: number[] }
  ) => {
    const lesson = only(
      await testDb
        .insert(schema.lessons)
        .values({ sectionId: section.id, order, title: `Lesson ${order}` })
        .returning()
    );
    const video = only(
      await testDb
        .insert(schema.videos)
        .values({
          lessonId: lesson.id,
          title: `Video ${order}`,
          originalFootagePath: `/footage/${order}`,
        })
        .returning()
    );
    const chapter = only(
      await testDb
        .insert(schema.chapters)
        .values({ videoId: video.id, name: "Chapter", order: "a0" })
        .returning()
    );
    for (const [index, durationSeconds] of content.mockupSeconds.entries()) {
      await testDb.insert(schema.clipMockups).values({
        videoId: video.id,
        chapterId: chapter.id,
        line: `line ${index}`,
        imagePath: `${index}.png`,
        order: `a${index + 1}`,
        durationSeconds,
      });
    }
    await run(
      Effect.gen(function* () {
        const clipOps = yield* ClipOperationsService;
        for (const [index, seconds] of content.clipSeconds.entries()) {
          const clip = yield* clipOps.createClip({
            videoId: video.id,
            videoFilename: "take.mp4",
            sourceStartTime: 10,
            sourceEndTime: 10 + seconds,
            text: "said",
            transcriptWords: [],
            beforeItemId: null,
          });
          if (index === 1) yield* clipOps.archiveClip(clip.id);
        }
      })
    );
    return { video, chapter };
  };
  return { addVideo };
};

describe("loadSectionReview", () => {
  it("steps over a Video with no Clip Mockups, and counts none of its Clips", async () => {
    const { addVideo } = await seedSection();
    const first = await addVideo(1, { mockupSeconds: [2], clipSeconds: [] });
    await addVideo(2, { mockupSeconds: [], clipSeconds: [60] });
    const third = await addVideo(3, { mockupSeconds: [4], clipSeconds: [] });

    const loaded = await review(first.video.id);

    expect(loaded.neighbours.nextVideoId).toBe(third.video.id);
    expect(loaded.sectionAround).toEqual({
      framesBefore: 0,
      totalFrames: segmentFrames(4).durationInFrames,
    });
  });

  it("counts the live Clips of a Video that has Clip Mockups too, and leaves out its own", async () => {
    const { addVideo } = await seedSection();
    await addVideo(1, { mockupSeconds: [2], clipSeconds: [10, 99] });
    const second = await addVideo(2, { mockupSeconds: [4], clipSeconds: [5] });

    const loaded = await review(second.video.id);

    const before = segmentFrames(2).durationInFrames + 300;
    expect(loaded.sectionAround).toEqual({
      framesBefore: before,
      totalFrames: before,
    });
  });

  it("carries the Video's comments, on a Clip Mockup or a Chapter", async () => {
    const { addVideo } = await seedSection();
    const { video, chapter } = await addVideo(1, {
      mockupSeconds: [2],
      clipSeconds: [],
    });
    await testDb
      .insert(schema.clipMockupComments)
      .values({ videoId: video.id, chapterId: chapter.id, body: "slow down" });

    const loaded = await review(video.id);

    expect(loaded.comments).toEqual([
      expect.objectContaining({
        chapterId: chapter.id,
        clipMockupId: null,
        body: "slow down",
      }),
    ]);
  });
});
