import { onFixtureBranch } from "../test-utils/fixture-branch.js";
import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Either, Layer } from "effect";
import { eq } from "drizzle-orm";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { ClipMockupOperationsService } from "./db-clip-mockup-operations.server.js";
import { ClipOperationsService } from "./db-clip-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import * as schema from "../db/schema.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
let testLayer: Layer.Layer<
  | CommitOperationsService
  | ClipMockupOperationsService
  | ClipOperationsService
  | ActingUser
>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = Layer.mergeAll(
    ActingUser.test,
    CommitOperationsService.Default,
    ClipMockupOperationsService.Default,
    ClipOperationsService.Default
  ).pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected a row");
  return row;
};

const insertOne = async <T>(rows: Promise<T[]>): Promise<T> => only(await rows);

const seedRows = async () => {
  const course = await insertOne(
    testDb.insert(schema.courses).values({ name: "Course" }).returning()
  );
  const draft = await insertOne(
    testDb
      .insert(schema.commits)
      .values({ repoId: course.id, name: "" })
      .returning()
  );
  const section = await insertOne(
    testDb
      .insert(schema.sections)
      .values({ commitId: draft.id, title: "01-intro", order: 1 })
      .returning()
  );
  const lesson = await insertOne(
    testDb
      .insert(schema.lessons)
      .values({ sectionId: section.id, order: 1, title: "Lesson" })
      .returning()
  );
  const newVideo = (title: string) =>
    insertOne(
      testDb
        .insert(schema.videos)
        .values({ lessonId: lesson.id, title, originalFootagePath: "/f" })
        .returning()
    );
  const newChapter = (videoId: string, name: string, order: string) =>
    insertOne(
      testDb
        .insert(schema.chapters)
        .values({ videoId, name, order })
        .returning()
    );
  const video = await newVideo("v");
  const other = await newVideo("w");
  const intro = await newChapter(video.id, "Intro", "a0");
  const payoff = await newChapter(video.id, "Payoff", "a2");
  const otherChapter = await newChapter(other.id, "Elsewhere", "a0");
  const mockup = (videoId: string, chapterId: string, order: string) => ({
    videoId,
    chapterId,
    line: `line ${order}`,
    imagePath: `${order}.png`,
    order,
  });
  await testDb
    .insert(schema.clipMockups)
    .values([
      mockup(video.id, intro.id, "a0"),
      mockup(video.id, intro.id, "a1"),
      mockup(video.id, payoff.id, "a0"),
      { ...mockup(video.id, payoff.id, "a1"), archived: true },
      mockup(other.id, otherChapter.id, "a0"),
    ]);
  return { course, draft, video, other };
};

const seed = () =>
  Effect.gen(function* () {
    const rows = yield* Effect.promise(seedRows);
    yield* (yield* ClipOperationsService).createClip({
      videoId: rows.video.id,
      videoFilename: "/f.mp4",
      sourceStartTime: 0,
      sourceEndTime: 1,
      text: "Hello",
      transcriptWords: [],
      beforeItemId: null,
    });
    return rows;
  });

const mockupsOf = (videoId: string) =>
  Effect.promise(() =>
    testDb.query.clipMockups.findMany({
      where: (m, { eq }) => eq(m.videoId, videoId),
    })
  );

describe("clearAnimatic", () => {
  it.effect(
    "archives every active Clip Mockup of the Video and reports how many",
    () =>
      Effect.gen(function* () {
        const { video } = yield* seed();
        const ops = yield* ClipMockupOperationsService;

        const result = yield* ops.clearAnimatic(video.id);

        expect(result).toEqual({ videoId: video.id, archived: 3 });
        const rows = yield* mockupsOf(video.id);
        expect(rows).toHaveLength(4);
        expect(rows.every((row) => row.archived)).toBe(true);
        expect(yield* ops.listClipMockupsByVideoId(video.id)).toEqual([]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "leaves the Video's Chapters and Clips, and other Videos, alone",
    () =>
      Effect.gen(function* () {
        const { video, other } = yield* seed();
        const ops = yield* ClipMockupOperationsService;

        yield* ops.clearAnimatic(video.id);

        const chapters = yield* Effect.promise(() =>
          testDb.query.chapters.findMany({
            where: (c, { eq }) => eq(c.videoId, video.id),
          })
        );
        expect(chapters.map((c) => [c.name, c.archived])).toEqual([
          ["Intro", false],
          ["Payoff", false],
        ]);
        const clips = yield* Effect.promise(() =>
          testDb.query.clips.findMany({
            where: (c, { eq }) => eq(c.videoId, video.id),
          })
        );
        expect(clips.map((c) => c.archived)).toEqual([false]);
        expect((yield* mockupsOf(other.id)).map((m) => m.archived)).toEqual([
          false,
        ]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("is a no-op on a Video with no active Clip Mockups", () =>
    Effect.gen(function* () {
      const { video } = yield* seed();
      const ops = yield* ClipMockupOperationsService;
      yield* ops.clearAnimatic(video.id);

      expect(yield* ops.clearAnimatic(video.id)).toEqual({
        videoId: video.id,
        archived: 0,
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("names a missing Video as not found", () =>
    Effect.gen(function* () {
      const ops = yield* ClipMockupOperationsService;

      const result = yield* ops
        .clearAnimatic("no-such-video")
        .pipe(Effect.flip);

      expect(result._tag).toBe("NotFoundError");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("is refused on a Commit's Video, archiving nothing", () =>
    Effect.gen(function* () {
      const { course, video } = yield* seed();
      const commits = yield* CommitOperationsService;
      yield* onFixtureBranch(
        commits.commitDraft({
          courseId: course.id,
          name: "v1",
          description: "",
        })
      );
      const committed = only(
        yield* Effect.promise(() =>
          testDb.query.videos.findMany({
            where: (v, { and, eq, ne }) =>
              and(eq(v.lineageId, video.lineageId), ne(v.id, video.id)),
          })
        )
      );
      const ops = yield* ClipMockupOperationsService;

      const result = yield* ops.clearAnimatic(committed.id).pipe(Effect.either);

      expect(Either.isLeft(result) && result.left._tag).toBe("NotDraftError");
      const rows = yield* mockupsOf(committed.id);
      expect(rows.filter((row) => !row.archived)).toHaveLength(3);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("marks the Draft changed", () =>
    Effect.gen(function* () {
      const { draft, video } = yield* seed();
      yield* Effect.promise(() =>
        testDb
          .update(schema.commits)
          .set({ hasChanges: false })
          .where(eq(schema.commits.id, draft.id))
      );
      const ops = yield* ClipMockupOperationsService;

      yield* ops.clearAnimatic(video.id);

      const after = yield* Effect.promise(() =>
        testDb.query.commits.findFirst({
          where: (v, { eq }) => eq(v.id, draft.id),
        })
      );
      expect(after?.hasChanges).toBe(true);
    }).pipe(Effect.provide(testLayer))
  );
});
