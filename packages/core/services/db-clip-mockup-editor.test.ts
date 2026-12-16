import { describe, expect, layer } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Either, Layer } from "effect";
import { eq } from "drizzle-orm";
import * as schema from "../db/schema.js";
import type { DraftOrCommitState } from "../db/schema.js";
import { ClipMockupCommentOperationsService } from "./db-clip-mockup-comment-operations.server.js";
import { createClipMockupOperations } from "./db-clip-mockup-operations.server.js";
import {
  stepClipMockup,
  unarchiveClipMockups,
} from "./db-clip-mockup-editor.server.js";
import { createClipOperations } from "./db-clip-operations.server.js";
import { readTimeline } from "./db-timeline.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
const db = () => DrizzleService.make(testDb);
let commentLayer: Layer.Layer<ClipMockupCommentOperationsService | ActingUser>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  commentLayer = ClipMockupCommentOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, db())),
    Layer.merge(ActingUser.test)
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const one = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("no row returned");
  return row;
};

const makeTimeline = (commitState: DraftOrCommitState = "draft") =>
  Effect.gen(function* () {
    const { videoId, versionId } = yield* Effect.promise(async () => {
      const course = one(
        await testDb
          .insert(schema.courses)
          .values({ name: "Course" })
          .returning()
      );
      const version = one(
        await testDb
          .insert(schema.commits)
          .values({ repoId: course.id, name: "" })
          .returning()
      );
      const section = one(
        await testDb
          .insert(schema.sections)
          .values({ commitId: version.id, title: "intro", order: 1 })
          .returning()
      );
      const lesson = one(
        await testDb
          .insert(schema.lessons)
          .values({ sectionId: section.id, title: "Lesson", order: 1 })
          .returning()
      );
      const video = one(
        await testDb
          .insert(schema.videos)
          .values({
            lessonId: lesson.id,
            title: "video.mp4",
            originalFootagePath: "/footage/video",
          })
          .returning()
      );
      return { videoId: video.id, versionId: version.id };
    });
    const mockups = yield* Effect.promise(async () => {
      await testDb.insert(schema.chapters).values([
        { videoId, name: "A", order: "a0" },
        { videoId, name: "B", order: "a4" },
      ]);
      return testDb
        .insert(schema.clipMockups)
        .values(
          [
            { line: "m1", order: "a2" },
            { line: "m2", order: "a3" },
            { line: "m3", order: "a5" },
          ].map(({ line, order }) => ({
            videoId,
            line,
            imagePath: `${line}.png`,
            order,
          }))
        )
        .returning();
    });
    const idOf = (line: string) =>
      one(mockups.filter((m) => m.line === line)).id;
    yield* createClipOperations(db()).createClip({
      videoId,
      videoFilename: "x.mp4",
      sourceStartTime: 0,
      sourceEndTime: 1,
      text: "clip",
      transcriptWords: [],
      beforeItemId: idOf("m1"),
    });
    yield* Effect.promise(() =>
      testDb
        .update(schema.commits)
        .set({ commitState })
        .where(eq(schema.commits.id, versionId))
    );
    return { videoId, m1: idOf("m1"), m2: idOf("m2"), m3: idOf("m3") };
  });

const namesOf = (videoId: string) =>
  readTimeline(testDb, videoId).pipe(
    Effect.map((items) =>
      items.map((item) =>
        item.type === "clip"
          ? "clip"
          : item.type === "chapter"
            ? `# ${item.data.name}`
            : item.data.line
      )
    )
  );

layer(ActingUser.test)((it) => {
  describe("unarchiveClipMockups", () => {
    it.effect(
      "undoes a delete: the same row, in its place, with its Comments",
      () =>
        Effect.gen(function* () {
          const { videoId, m2 } = yield* makeTimeline();
          const comments = yield* ClipMockupCommentOperationsService;
          yield* comments.createClipMockupComment(
            { type: "clip-mockup", id: m2 },
            "Say this slower."
          );
          const before = yield* Effect.promise(() =>
            testDb.query.clipMockups.findFirst({
              where: eq(schema.clipMockups.id, m2),
            })
          );

          yield* createClipMockupOperations(testDb).archiveClipMockups([m2]);
          expect(yield* namesOf(videoId)).toEqual([
            "# A",
            "clip",
            "m1",
            "# B",
            "m3",
          ]);
          expect(
            yield* comments.listClipMockupCommentsByVideoId(videoId)
          ).toEqual([]);

          const [restored] = yield* unarchiveClipMockups(testDb, [m2]);

          expect(restored).toEqual(before);
          expect(yield* namesOf(videoId)).toEqual([
            "# A",
            "clip",
            "m1",
            "m2",
            "# B",
            "m3",
          ]);
          const back = yield* comments.listClipMockupCommentsByVideoId(videoId);
          expect(back.map((c) => [c.clipMockupId, c.body])).toEqual([
            [m2, "Say this slower."],
          ]);
        }).pipe(Effect.provide(commentLayer))
    );

    it.effect("restores nothing when one id is not archived", () =>
      Effect.gen(function* () {
        const { m1, m2 } = yield* makeTimeline();
        yield* createClipMockupOperations(testDb).archiveClipMockups([m1]);

        const result = yield* Effect.either(
          unarchiveClipMockups(testDb, [m1, m2])
        );

        expect(Either.isLeft(result)).toBe(true);
        const row = yield* Effect.promise(() =>
          testDb.query.clipMockups.findFirst({
            where: eq(schema.clipMockups.id, m1),
          })
        );
        expect(row?.archived).toBe(true);
      })
    );

    it.effect("refuses a Commit's Clip Mockup", () =>
      Effect.gen(function* () {
        const { m1 } = yield* makeTimeline("committed");
        yield* Effect.promise(() =>
          testDb
            .update(schema.clipMockups)
            .set({ archived: true })
            .where(eq(schema.clipMockups.id, m1))
        );

        const result = yield* Effect.either(unarchiveClipMockups(testDb, [m1]));

        expect(Either.isLeft(result) && result.left._tag).toBe("NotDraftError");
      })
    );
  });

  describe("stepClipMockup", () => {
    it.effect(
      "moves one item at a time past Clips, Clip Mockups and Chapters",
      () =>
        Effect.gen(function* () {
          const { videoId, m1, m3 } = yield* makeTimeline();

          yield* stepClipMockup(testDb, m1, "up");
          expect(yield* namesOf(videoId)).toEqual([
            "# A",
            "m1",
            "clip",
            "m2",
            "# B",
            "m3",
          ]);

          yield* stepClipMockup(testDb, m1, "down");
          yield* stepClipMockup(testDb, m1, "down");
          expect(yield* namesOf(videoId)).toEqual([
            "# A",
            "clip",
            "m2",
            "m1",
            "# B",
            "m3",
          ]);

          yield* stepClipMockup(testDb, m3, "up");
          expect(yield* namesOf(videoId)).toEqual([
            "# A",
            "clip",
            "m2",
            "m1",
            "m3",
            "# B",
          ]);
        })
    );

    it.effect("does nothing at either end of the timeline", () =>
      Effect.gen(function* () {
        const { videoId, m3 } = yield* makeTimeline();

        const moved = yield* stepClipMockup(testDb, m3, "down");

        expect(moved).toBe(false);
        expect((yield* namesOf(videoId)).at(-1)).toBe("m3");
      })
    );

    it.effect("writes nothing when the check refuses", () =>
      Effect.gen(function* () {
        const { videoId, m1 } = yield* makeTimeline();

        const result = yield* Effect.either(
          stepClipMockup(testDb, m1, "up", (_items, beforeId) =>
            Effect.fail(`refused before ${beforeId}`)
          )
        );

        expect(Either.isLeft(result) && result.left).toMatch(/^refused before/);
        expect(yield* namesOf(videoId)).toEqual([
          "# A",
          "clip",
          "m1",
          "m2",
          "# B",
          "m3",
        ]);
      })
    );
  });
});
