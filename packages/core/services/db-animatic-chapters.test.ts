import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { ClipMockupOperationsService } from "./db-clip-mockup-operations.server.js";
import { ClipOperationsService } from "./db-clip-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import * as schema from "../db/schema.js";
import { readTimeline } from "./db-timeline.server.js";
import type { DraftOrCommitState } from "../db/schema.js";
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
  const result = await createTestDb();
  testDb = result.testDb;
  const drizzle = Layer.succeed(DrizzleService, DrizzleService.make(testDb));
  testLayer = Layer.mergeAll(
    ActingUser.test,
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
        .insert(schema.commits)
        .values({ repoId: course.id, name: "", commitState })
        .returning()
    );
    const section = await insertOne(
      testDb
        .insert(schema.sections)
        .values({ commitId: version.id, title: "s", order: 1 })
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

const addClip = (videoId: string, beforeItemId: string | null = null) =>
  Effect.gen(function* () {
    return yield* (yield* ClipOperationsService).createClip({
      videoId,
      videoFilename: "x.mp4",
      sourceStartTime: 0,
      sourceEndTime: 1,
      text: "",
      transcriptWords: [],
      beforeItemId,
    });
  });

const timelineOf = (videoId: string) =>
  Effect.gen(function* () {
    const items = yield* readTimeline(testDb, videoId);
    return items.map((item) =>
      item.type === "clip"
        ? `clip ${item.data.id}`
        : item.type === "chapter"
          ? `chapter ${item.data.name}`
          : `mockup ${item.data.line}`
    );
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
        yield* ops.createClipMockups(video.id, [moment("Late")], {
          type: "end",
        });
        yield* ops.createClipMockups(video.id, [moment("One")], {
          type: "end-of-chapter",
          chapterId: first.id,
        });
        yield* ops.createClipMockups(video.id, [moment("Two")], {
          type: "end-of-chapter",
          chapterId: first.id,
        });

        expect(yield* animaticOf(video.id)).toEqual({
          chapters: ["First", "Second"],
          lines: ["First: One", "First: Two", "Second: Late"],
        });
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "appends to the end of a Video with no Chapter, unchaptered, opening none",
    () =>
      Effect.gen(function* () {
        const video = yield* makeVideo();
        const ops = yield* ClipMockupOperationsService;
        yield* ops.createClipMockups(video.id, [moment("One")], {
          type: "end",
        });

        expect(yield* animaticOf(video.id)).toEqual({
          chapters: [],
          lines: ["-: One"],
        });
        const [row] = yield* ops.listClipMockupsByVideoId(video.id);
        const stored = yield* Effect.promise(() =>
          testDb.query.clipMockups.findFirst({
            where: (t, { eq }) => eq(t.id, row?.id ?? ""),
          })
        );
        expect(stored?.chapterId).toBeNull();
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "appends to the end of the Video, after its last Clip, and with a Chapter after that Chapter's last Clip",
    () =>
      Effect.gen(function* () {
        const video = yield* makeVideo();
        const first = yield* makeChapter(video.id, "First", "a0");
        const c1 = yield* addClip(video.id);
        yield* makeChapter(video.id, "Second", "a5");
        const c2 = yield* addClip(video.id);
        const ops = yield* ClipMockupOperationsService;
        yield* ops.createClipMockups(video.id, [moment("End")], {
          type: "end",
        });
        yield* ops.createClipMockups(video.id, [moment("One"), moment("Two")], {
          type: "end-of-chapter",
          chapterId: first.id,
        });

        expect(yield* timelineOf(video.id)).toEqual([
          "chapter First",
          `clip ${c1.id}`,
          "mockup One",
          "mockup Two",
          "chapter Second",
          `clip ${c2.id}`,
          "mockup End",
        ]);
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
          { type: "end-of-chapter", chapterId: first.id }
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
        ops.createClipMockups(video.id, [moment("One")], {
          type: "end-of-chapter",
          chapterId: foreign.id,
        })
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
        ops.createClipMockups(video.id, [moment("One")], { type: "end" })
      );

      expect(error._tag).toBe("NotDraftError");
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
        yield* ops.createClipMockups(video.id, [moment("Three")], {
          type: "end-of-chapter",
          chapterId: c.id,
        });
        yield* ops.createClipMockups(video.id, [moment("One"), moment("Two")], {
          type: "end-of-chapter",
          chapterId: a.id,
        });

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

  it.effect(
    "merges Clips, Chapters and Clip Mockups into one timeline, a Clip Mockup's Chapter being the one above it",
    () =>
      Effect.gen(function* () {
        const video = yield* makeVideo();
        const a = yield* makeChapter(video.id, "A", "a1");
        const clip = yield* addClip(video.id);
        const ops = yield* ClipMockupOperationsService;
        yield* ops.createClipMockups(video.id, [moment("One")], {
          type: "end-of-chapter",
          chapterId: a.id,
        });
        yield* ops.createClipMockups(
          video.id,
          [{ type: "chapter", name: "B" }, moment("Two")],
          { type: "end" }
        );
        const clips = yield* ClipOperationsService;
        const late = yield* addClip(video.id);

        expect(
          (yield* clips.listTimelineOrder(video.id)).map((i) => i.type)
        ).toEqual([
          "chapter",
          "clip",
          "clipMockup",
          "chapter",
          "clipMockup",
          "clip",
        ]);
        expect(yield* timelineOf(video.id)).toEqual([
          "chapter A",
          `clip ${clip.id}`,
          "mockup One",
          "chapter B",
          "mockup Two",
          `clip ${late.id}`,
        ]);
        expect(yield* animaticOf(video.id)).toEqual({
          chapters: ["A", "B"],
          lines: ["A: One", "B: Two"],
        });
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("lists Clip Mockups above the first Chapter as unchaptered", () =>
    Effect.gen(function* () {
      const video = yield* makeVideo();
      const ops = yield* ClipMockupOperationsService;
      yield* ops.createClipMockups(video.id, [moment("Hook")], { type: "end" });
      yield* makeChapter(video.id, "Later", "a5");
      yield* ops.createClipMockups(video.id, [moment("Body")], { type: "end" });

      expect(yield* animaticOf(video.id)).toEqual({
        chapters: ["Later"],
        lines: ["-: Hook", "Later: Body"],
      });
      expect(
        (yield* ops.listAnimaticOrder(video.id)).map((i) =>
          i.type === "chapter" ? "chapter" : i.chapterId === null ? "-" : "in"
        )
      ).toEqual(["-", "chapter", "in"]);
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
        { type: "end-of-chapter", chapterId: a.id }
      );
      const [three] = yield* ops.createClipMockups(
        video.id,
        [moment("Three")],
        { type: "end-of-chapter", chapterId: b.id }
      );
      if (!one || !two || !three) throw new Error("expected three rows");

      yield* ops.moveClipMockup(two.id, {
        type: "before",
        itemId: one.id,
      });
      expect((yield* animaticOf(video.id)).lines).toEqual([
        "A: Two",
        "A: One",
        "B: Three",
      ]);

      yield* ops.moveClipMockup(one.id, {
        type: "before",
        itemId: three.id,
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

  it.effect(
    "moves to the end of a Chapter after its Clips, and before a Clip Mockup among Clips",
    () =>
      Effect.gen(function* () {
        const video = yield* makeVideo();
        const a = yield* makeChapter(video.id, "A", "a0");
        const ops = yield* ClipMockupOperationsService;
        const [one] = yield* ops.createClipMockups(video.id, [moment("One")], {
          type: "end",
        });
        const clip = yield* addClip(video.id);
        const [two] = yield* ops.createClipMockups(video.id, [moment("Two")], {
          type: "end",
        });
        if (!one || !two) throw new Error("expected two rows");

        yield* ops.moveClipMockup(one.id, {
          type: "end-of-chapter",
          chapterId: a.id,
        });
        expect(yield* timelineOf(video.id)).toEqual([
          "chapter A",
          `clip ${clip.id}`,
          "mockup Two",
          "mockup One",
        ]);

        yield* ops.moveClipMockup(one.id, {
          type: "before",
          itemId: two.id,
        });
        expect(yield* timelineOf(video.id)).toEqual([
          "chapter A",
          `clip ${clip.id}`,
          "mockup One",
          "mockup Two",
        ]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses a Chapter of another Video", () =>
    Effect.gen(function* () {
      const video = yield* makeVideo();
      const other = yield* makeVideo();
      const foreign = yield* makeChapter(other.id, "Foreign", "a0");
      const ops = yield* ClipMockupOperationsService;
      const [one] = yield* ops.createClipMockups(video.id, [moment("One")], {
        type: "end",
      });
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
    "leaves its Clip Mockups where they are, now under the Chapter above",
    () =>
      Effect.gen(function* () {
        const video = yield* makeVideo();
        const a = yield* makeChapter(video.id, "A", "a0");
        const b = yield* makeChapter(video.id, "B", "a1");
        const ops = yield* ClipMockupOperationsService;
        yield* ops.createClipMockups(video.id, [moment("One")], {
          type: "end-of-chapter",
          chapterId: a.id,
        });
        yield* ops.createClipMockups(
          video.id,
          [moment("Two"), moment("Three")],
          { type: "end-of-chapter", chapterId: b.id }
        );
        const keysBefore = (yield* ops.listAnimaticOrder(video.id)).flatMap(
          (i) => (i.type === "clipMockup" ? [i.order] : [])
        );

        yield* (yield* ClipOperationsService).archiveChapter(b.id);

        expect(yield* animaticOf(video.id)).toEqual({
          chapters: ["A"],
          lines: ["A: One", "A: Two", "A: Three"],
        });
        expect(
          (yield* ops.listAnimaticOrder(video.id)).flatMap((i) =>
            i.type === "clipMockup" ? [i.order] : []
          )
        ).toEqual(keysBefore);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "archives a Video's only Chapter, leaving its Clip Mockups unchaptered",
    () =>
      Effect.gen(function* () {
        const video = yield* makeVideo();
        const only = yield* makeChapter(video.id, "Only", "a0");
        const ops = yield* ClipMockupOperationsService;
        yield* ops.createClipMockups(video.id, [moment("One")], {
          type: "end-of-chapter",
          chapterId: only.id,
        });

        yield* (yield* ClipOperationsService).archiveChapter(only.id);

        expect(yield* animaticOf(video.id)).toEqual({
          chapters: [],
          lines: ["-: One"],
        });
      }).pipe(Effect.provide(testLayer))
  );
});

describe("moving a Chapter", () => {
  it.effect(
    "carries its Clip Mockups, and lands past those opening its anchor",
    () =>
      Effect.gen(function* () {
        const video = yield* makeVideo();
        const a = yield* makeChapter(video.id, "A", "a0");
        const b = yield* makeChapter(video.id, "B", "a1");
        const ops = yield* ClipMockupOperationsService;
        yield* ops.createClipMockups(video.id, [moment("a1")], {
          type: "end-of-chapter",
          chapterId: a.id,
        });
        yield* ops.createClipMockups(video.id, [moment("b1")], {
          type: "end-of-chapter",
          chapterId: b.id,
        });
        const clipOps = yield* ClipOperationsService;
        const [b1] = (yield* ops.readAnimatic(video.id)).clipMockups.slice(1);

        yield* clipOps.moveChapterToPosition(a.id, b1?.id ?? "");
        expect(yield* timelineOf(video.id)).toEqual([
          "chapter B",
          "mockup b1",
          "chapter A",
          "mockup a1",
        ]);

        yield* clipOps.reorderChapter(a.id, "up");
        expect(yield* timelineOf(video.id)).toEqual([
          "chapter A",
          "mockup a1",
          "chapter B",
          "mockup b1",
        ]);
      }).pipe(Effect.provide(testLayer))
  );
});
