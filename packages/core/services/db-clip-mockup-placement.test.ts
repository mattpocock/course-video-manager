import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { ClipMockupOperationsService } from "./db-clip-mockup-operations.server.js";
import { ClipOperationsService } from "./db-clip-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import * as schema from "../db/schema.js";
import { readTimeline } from "./db-timeline.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
let testLayer: Layer.Layer<
  ClipMockupOperationsService | ClipOperationsService | ActingUser
>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = Layer.mergeAll(
    ActingUser.test,
    ClipMockupOperationsService.Default,
    ClipOperationsService.Default
  ).pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const insertOne = async <T>(rows: Promise<T[]>): Promise<T> => {
  const [row] = await rows;
  if (row === undefined) throw new Error("no row returned");
  return row;
};

const seed = () =>
  Effect.gen(function* () {
    const video = yield* Effect.promise(() =>
      insertOne(
        testDb
          .insert(schema.videos)
          .values({ title: "v.mp4", originalFootagePath: "/f" })
          .returning()
      )
    );
    const chapter = (name: string, order: string) =>
      Effect.promise(() =>
        insertOne(
          testDb
            .insert(schema.chapters)
            .values({ videoId: video.id, name, order })
            .returning()
        )
      );
    const clips = yield* ClipOperationsService;
    const clip = (text: string) =>
      clips.createClip({
        videoId: video.id,
        videoFilename: "x.mp4",
        sourceStartTime: 0,
        sourceEndTime: 1,
        text,
        transcriptWords: [],
        beforeItemId: null,
      });
    const setup = yield* chapter("Setup", "a0");
    const c1 = yield* clip("c1");
    const c2 = yield* clip("c2");
    const fix = yield* chapter("Fix", "a5");
    const c3 = yield* clip("c3");
    return { videoId: video.id, setup, c1, c2, fix, c3 };
  });

const moment = (line: string) => ({
  type: "clipMockup" as const,
  line,
  imagePath: `${line}.png`,
});

const timelineOf = (videoId: string) =>
  Effect.gen(function* () {
    return (yield* readTimeline(testDb, videoId)).map((item) =>
      item.type === "clip"
        ? item.data.text
        : item.type === "chapter"
          ? `# ${item.data.name}`
          : item.data.line
    );
  });

describe("createClipMockups with a placement", () => {
  it.effect("lands a run right before or right after a Clip", () =>
    Effect.gen(function* () {
      const t = yield* seed();
      const ops = yield* ClipMockupOperationsService;

      yield* ops.createClipMockups(t.videoId, [moment("A"), moment("B")], {
        type: "before",
        itemId: t.c2.id,
      });
      const [after] = yield* ops.createClipMockups(t.videoId, [moment("C")], {
        type: "after",
        itemId: t.c2.id,
      });

      expect(yield* timelineOf(t.videoId)).toEqual([
        "# Setup",
        "c1",
        "A",
        "B",
        "c2",
        "C",
        "# Fix",
        "c3",
      ]);
      expect(after?.type === "clipMockup" && after.chapterId).toBe(t.setup.id);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "lands right after a Chapter header, or before it at the end of the Chapter above",
    () =>
      Effect.gen(function* () {
        const t = yield* seed();
        const ops = yield* ClipMockupOperationsService;

        const [opening] = yield* ops.createClipMockups(
          t.videoId,
          [moment("A")],
          { type: "after", itemId: t.fix.id }
        );
        yield* ops.createClipMockups(t.videoId, [moment("B")], {
          type: "before",
          itemId: t.fix.id,
        });

        expect(yield* timelineOf(t.videoId)).toEqual([
          "# Setup",
          "c1",
          "c2",
          "B",
          "# Fix",
          "A",
          "c3",
        ]);
        expect(opening?.type === "clipMockup" && opening.chapterId).toBe(
          t.fix.id
        );
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "lands beside another Clip Mockup, and a chapter entry opens a Chapter there",
    () =>
      Effect.gen(function* () {
        const t = yield* seed();
        const ops = yield* ClipMockupOperationsService;
        const [a] = yield* ops.createClipMockups(t.videoId, [moment("A")], {
          type: "after",
          itemId: t.c1.id,
        });

        yield* ops.createClipMockups(
          t.videoId,
          [moment("B"), { type: "chapter", name: "Mid" }, moment("C")],
          { type: "after", itemId: a?.id ?? "" }
        );

        expect(yield* timelineOf(t.videoId)).toEqual([
          "# Setup",
          "c1",
          "A",
          "B",
          "# Mid",
          "C",
          "c2",
          "# Fix",
          "c3",
        ]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "refuses an anchor that is not on this Video's timeline, writing nothing",
    () =>
      Effect.gen(function* () {
        const t = yield* seed();
        const other = yield* seed();
        const ops = yield* ClipMockupOperationsService;

        const error = yield* Effect.flip(
          ops.createClipMockups(t.videoId, [moment("A")], {
            type: "before",
            itemId: other.c1.id,
          })
        );

        expect(error._tag).toBe("NotFoundError");
        expect(yield* ops.listClipMockupsByVideoId(t.videoId)).toEqual([]);
      }).pipe(Effect.provide(testLayer))
  );
});

describe("moveClipMockup with a placement", () => {
  it.effect("moves a Clip Mockup between two Clips, or after a Chapter", () =>
    Effect.gen(function* () {
      const t = yield* seed();
      const ops = yield* ClipMockupOperationsService;
      const [a, b] = yield* ops.createClipMockups(
        t.videoId,
        [moment("A"), moment("B")],
        { type: "end" }
      );

      const moved = yield* ops.moveClipMockup(a?.id ?? "", {
        type: "after",
        itemId: t.c1.id,
      });
      yield* ops.moveClipMockup(b?.id ?? "", {
        type: "after",
        itemId: t.fix.id,
      });

      expect(moved.chapterId).toBe(t.setup.id);
      expect(yield* timelineOf(t.videoId)).toEqual([
        "# Setup",
        "c1",
        "A",
        "c2",
        "# Fix",
        "B",
        "c3",
      ]);
    }).pipe(Effect.provide(testLayer))
  );
});
