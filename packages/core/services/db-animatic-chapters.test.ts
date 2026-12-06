import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { eq } from "drizzle-orm";
import { ClipMockupOperationsService } from "./db-clip-mockup-operations.server.js";
import { ClipOperationsService } from "./db-clip-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import * as schema from "../db/schema.js";
import type { DraftOrCommitState } from "../db/schema.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";

let testDb: TestDb;
let testLayer: Layer.Layer<ClipMockupOperationsService | ClipOperationsService>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
  const drizzle = Layer.succeed(DrizzleService, DrizzleService.make(testDb));
  testLayer = Layer.mergeAll(
    ClipMockupOperationsService.Default,
    ClipOperationsService.Default
  ).pipe(Layer.provide(drizzle));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const insertOne = async <T>(rows: Promise<T[]>): Promise<T> => {
  const [row] = await rows;
  if (row === undefined) throw new Error("no row returned");
  return row;
};

const makeVideo = (commitState: DraftOrCommitState | null = null) =>
  Effect.promise(async () => {
    if (commitState === null) {
      return insertOne(
        testDb
          .insert(schema.videos)
          .values({ title: "v.mp4", originalFootagePath: "/f" })
          .returning()
      );
    }
    const course = await insertOne(
      testDb.insert(schema.courses).values({ name: "Course" }).returning()
    );
    const version = await insertOne(
      testDb
        .insert(schema.courseVersions)
        .values({ repoId: course.id, name: "", commitState })
        .returning()
    );
    const section = await insertOne(
      testDb
        .insert(schema.sections)
        .values({ repoVersionId: version.id, title: "s", order: 1 })
        .returning()
    );
    const lesson = await insertOne(
      testDb
        .insert(schema.lessons)
        .values({ sectionId: section.id, title: "l", order: 1 })
        .returning()
    );
    return insertOne(
      testDb
        .insert(schema.videos)
        .values({
          lessonId: lesson.id,
          title: "v.mp4",
          originalFootagePath: "/f",
        })
        .returning()
    );
  });

const makeChapter = (videoId: string, name: string, order: string) =>
  Effect.promise(() =>
    insertOne(
      testDb
        .insert(schema.chapters)
        .values({ videoId, name, order })
        .returning()
    )
  );

const moment = (line: string) => ({
  type: "clipMockup" as const,
  line,
  imagePath: `${line}.png`,
});

const animaticOf = (videoId: string) =>
  Effect.gen(function* () {
    const ops = yield* ClipMockupOperationsService;
    const animatic = yield* ops.readAnimatic(videoId);
    const nameOf = new Map(animatic.chapters.map((c) => [c.id, c.name]));
    return {
      chapters: animatic.chapters.map((c) => c.name),
      lines: animatic.clipMockups.map(
        (m) => `${nameOf.get(m.chapterId ?? "") ?? "-"}: ${m.line}`
      ),
    };
  });

describe("creating Clip Mockups into Chapters", () => {
  it.effect(
    "lands a batch in the Chapter named, after its own Clip Mockups",
    () =>
      Effect.gen(function* () {
        const video = yield* makeVideo();
        const first = yield* makeChapter(video.id, "First", "a0");
        yield* makeChapter(video.id, "Second", "a1");
        const ops = yield* ClipMockupOperationsService;
        yield* ops.createClipMockups(video.id, [moment("Late")]);
        yield* ops.createClipMockups(video.id, [moment("One")], first.id);
        yield* ops.createClipMockups(video.id, [moment("Two")], first.id);

        expect(yield* animaticOf(video.id)).toEqual({
          chapters: ["First", "Second"],
          lines: ["First: One", "First: Two", "Second: Late"],
        });
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("opens an Intro at the start of a Video with no Chapter", () =>
    Effect.gen(function* () {
      const video = yield* makeVideo();
      const ops = yield* ClipMockupOperationsService;
      yield* ops.createClipMockups(video.id, [moment("One")]);

      expect(yield* animaticOf(video.id)).toEqual({
        chapters: ["Intro"],
        lines: ["Intro: One"],
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "opens a real Chapter from a batch entry, right after the current one, and lands later entries in it",
    () =>
      Effect.gen(function* () {
        const video = yield* makeVideo();
        const first = yield* makeChapter(video.id, "First", "a0");
        yield* makeChapter(video.id, "Last", "a1");
        const ops = yield* ClipMockupOperationsService;

        const created = yield* ops.createClipMockups(
          video.id,
          [moment("One"), { type: "chapter", name: "Middle" }, moment("Two")],
          first.id
        );

        expect(created.map((r) => r.type)).toEqual([
          "clipMockup",
          "chapter",
          "clipMockup",
        ]);
        expect(yield* animaticOf(video.id)).toEqual({
          chapters: ["First", "Middle", "Last"],
          lines: ["First: One", "Middle: Two"],
        });
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses a Chapter of another Video, writing nothing", () =>
    Effect.gen(function* () {
      const video = yield* makeVideo();
      const other = yield* makeVideo();
      const foreign = yield* makeChapter(other.id, "Foreign", "a0");
      const ops = yield* ClipMockupOperationsService;

      const error = yield* Effect.flip(
        ops.createClipMockups(video.id, [moment("One")], foreign.id)
      );

      expect(error._tag).toBe("AnimaticChapterRefusedError");
      expect((yield* animaticOf(video.id)).lines).toEqual([]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses a write to a Commit's Video (the Draft guard)", () =>
    Effect.gen(function* () {
      const video = yield* makeVideo("committed");
      const ops = yield* ClipMockupOperationsService;

      const error = yield* Effect.flip(
        ops.createClipMockups(video.id, [moment("One")])
      );

      expect(error._tag).toBe("VersionNotDraftError");
    }).pipe(Effect.provide(testLayer))
  );
});

describe("the Animatic order", () => {
  it.effect(
    "lists Chapters in timeline order, keeps a Chapter with no Clip Mockups, and numbers Clip Mockups across the Video",
    () =>
      Effect.gen(function* () {
        const video = yield* makeVideo();
        const a = yield* makeChapter(video.id, "A", "a0");
        yield* makeChapter(video.id, "Empty", "a1");
        const c = yield* makeChapter(video.id, "C", "a2");
        const ops = yield* ClipMockupOperationsService;
        yield* ops.createClipMockups(video.id, [moment("Three")], c.id);
        yield* ops.createClipMockups(
          video.id,
          [moment("One"), moment("Two")],
          a.id
        );

        const order = yield* ops.listAnimaticOrder(video.id);
        expect(order.map((i) => i.type)).toEqual([
          "chapter",
          "clipMockup",
          "clipMockup",
          "chapter",
          "chapter",
          "clipMockup",
        ]);
        const badge = (yield* ops.listClipMockupsByVideoId(video.id)).map(
          (m, i) => `${i + 1} ${m.line}`
        );
        expect(badge).toEqual(["1 One", "2 Two", "3 Three"]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("keeps Clip keys and Clip Mockup keys apart", () =>
    Effect.gen(function* () {
      const video = yield* makeVideo();
      const a = yield* makeChapter(video.id, "A", "a1");
      const clips = yield* ClipOperationsService;
      yield* clips.createClip({
        videoId: video.id,
        videoFilename: "x.mp4",
        sourceStartTime: 0,
        sourceEndTime: 1,
        text: "",
        transcriptWords: [],
        beforeItemId: null,
      });
      const ops = yield* ClipMockupOperationsService;
      yield* ops.createClipMockups(video.id, [moment("One")], a.id);
      yield* ops.createClipMockups(video.id, [
        { type: "chapter", name: "B" },
        moment("Two"),
      ]);

      const timeline = yield* clips.listTimelineOrder(video.id);
      expect(timeline.map((i) => i.type)).toEqual([
        "chapter",
        "clip",
        "chapter",
      ]);
      expect(yield* animaticOf(video.id)).toEqual({
        chapters: ["A", "B"],
        lines: ["A: One", "B: Two"],
      });
    }).pipe(Effect.provide(testLayer))
  );
});

describe("moving a Clip Mockup", () => {
  it.effect("moves within a Chapter and between Chapters of its Video", () =>
    Effect.gen(function* () {
      const video = yield* makeVideo();
      const a = yield* makeChapter(video.id, "A", "a0");
      const b = yield* makeChapter(video.id, "B", "a1");
      const ops = yield* ClipMockupOperationsService;
      const [one, two] = yield* ops.createClipMockups(
        video.id,
        [moment("One"), moment("Two")],
        a.id
      );
      const [three] = yield* ops.createClipMockups(
        video.id,
        [moment("Three")],
        b.id
      );
      if (!one || !two || !three) throw new Error("expected three rows");

      yield* ops.moveClipMockup(two.id, {
        type: "before",
        clipMockupId: one.id,
      });
      expect((yield* animaticOf(video.id)).lines).toEqual([
        "A: Two",
        "A: One",
        "B: Three",
      ]);

      yield* ops.moveClipMockup(one.id, {
        type: "before",
        clipMockupId: three.id,
      });
      yield* ops.moveClipMockup(two.id, {
        type: "end-of-chapter",
        chapterId: b.id,
      });
      expect((yield* animaticOf(video.id)).lines).toEqual([
        "B: One",
        "B: Three",
        "B: Two",
      ]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses a Chapter of another Video", () =>
    Effect.gen(function* () {
      const video = yield* makeVideo();
      const other = yield* makeVideo();
      const foreign = yield* makeChapter(other.id, "Foreign", "a0");
      const ops = yield* ClipMockupOperationsService;
      const [one] = yield* ops.createClipMockups(video.id, [moment("One")]);
      if (!one) throw new Error("expected a row");

      const error = yield* Effect.flip(
        ops.moveClipMockup(one.id, {
          type: "end-of-chapter",
          chapterId: foreign.id,
        })
      );

      expect(error._tag).toBe("AnimaticChapterRefusedError");
    }).pipe(Effect.provide(testLayer))
  );
});

describe("archiving a Chapter", () => {
  it.effect(
    "moves its Clip Mockups into the Chapter above, after its own",
    () =>
      Effect.gen(function* () {
        const video = yield* makeVideo();
        const a = yield* makeChapter(video.id, "A", "a0");
        const b = yield* makeChapter(video.id, "B", "a1");
        const ops = yield* ClipMockupOperationsService;
        yield* ops.createClipMockups(video.id, [moment("One")], a.id);
        yield* ops.createClipMockups(
          video.id,
          [moment("Two"), moment("Three")],
          b.id
        );

        yield* (yield* ClipOperationsService).archiveChapter(b.id);

        expect(yield* animaticOf(video.id)).toEqual({
          chapters: ["A"],
          lines: ["A: One", "A: Two", "A: Three"],
        });
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "moves the first Chapter's Clip Mockups into the one below, before its own",
    () =>
      Effect.gen(function* () {
        const video = yield* makeVideo();
        const a = yield* makeChapter(video.id, "A", "a0");
        const b = yield* makeChapter(video.id, "B", "a1");
        const ops = yield* ClipMockupOperationsService;
        yield* ops.createClipMockups(video.id, [moment("One")], a.id);
        yield* ops.createClipMockups(video.id, [moment("Two")], b.id);

        yield* (yield* ClipOperationsService).archiveChapter(a.id);

        expect(yield* animaticOf(video.id)).toEqual({
          chapters: ["B"],
          lines: ["B: One", "B: Two"],
        });
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "refuses to archive a Video's only Chapter while it holds Clip Mockups",
    () =>
      Effect.gen(function* () {
        const video = yield* makeVideo();
        const only = yield* makeChapter(video.id, "Only", "a0");
        const ops = yield* ClipMockupOperationsService;
        yield* ops.createClipMockups(video.id, [moment("One")], only.id);

        const error = yield* Effect.flip(
          (yield* ClipOperationsService).archiveChapter(only.id)
        );

        expect(error._tag).toBe("AnimaticChapterRefusedError");
        const [row] = yield* Effect.promise(() =>
          testDb
            .select()
            .from(schema.chapters)
            .where(eq(schema.chapters.id, only.id))
        );
        expect(row?.archived).toBe(false);
      }).pipe(Effect.provide(testLayer))
  );
});
