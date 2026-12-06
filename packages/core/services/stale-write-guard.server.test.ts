import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Data, Effect } from "effect";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";
import { withDbTransaction } from "./with-db-transaction.server.js";
import { bumpRev, type RevNoun } from "./stale-write-guard.server.js";

let testDb: TestDb;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("insert returned no row");
  return row;
};

const seed = () =>
  Effect.promise(async () => {
    const course = only(
      await testDb.insert(schema.courses).values({ name: "Course" }).returning()
    );
    const version = only(
      await testDb
        .insert(schema.courseVersions)
        .values({ repoId: course.id, name: "" })
        .returning()
    );
    const section = only(
      await testDb
        .insert(schema.sections)
        .values({ repoVersionId: version.id, title: "Section", order: 1 })
        .returning()
    );
    const lesson = only(
      await testDb
        .insert(schema.lessons)
        .values({ sectionId: section.id, order: 1 })
        .returning()
    );
    const video = only(
      await testDb
        .insert(schema.videos)
        .values({
          lessonId: lesson.id,
          title: "Video",
          originalFootagePath: "footage.mp4",
        })
        .returning()
    );
    const beat = only(
      await testDb
        .insert(schema.beats)
        .values({ videoId: video.id, order: "a0" })
        .returning()
    );
    const clipMockup = only(
      await testDb
        .insert(schema.clipMockups)
        .values({
          videoId: video.id,
          line: "Line",
          imagePath: "frame.png",
          order: "a0",
        })
        .returning()
    );
    const chapter = only(
      await testDb
        .insert(schema.chapters)
        .values({ videoId: video.id, name: "Intro", order: "a0" })
        .returning()
    );
    const pitch = only(
      await testDb.insert(schema.pitches).values({ title: "Pitch" }).returning()
    );
    const deliverable = only(
      await testDb
        .insert(schema.deliverables)
        .values({ title: "Deliverable", date: "2026-12-03" })
        .returning()
    );
    const ids: Record<RevNoun, string> = {
      section: section.id,
      lesson: lesson.id,
      video: video.id,
      beat: beat.id,
      clipMockup: clipMockup.id,
      chapter: chapter.id,
      pitch: pitch.id,
      deliverable: deliverable.id,
    };
    return ids;
  });

const NOUNS: readonly RevNoun[] = [
  "section",
  "lesson",
  "video",
  "beat",
  "clipMockup",
  "chapter",
  "pitch",
  "deliverable",
];

class WriteFailed extends Data.TaggedError("WriteFailed") {}

describe.each(NOUNS)("bumpRev on a %s", (noun) => {
  it.effect("bumps a row saved against its current Rev", () =>
    Effect.gen(function* () {
      const ids = yield* seed();

      expect(yield* bumpRev(testDb, noun, ids[noun], 0)).toBe(1);
      expect(yield* bumpRev(testDb, noun, ids[noun], 1)).toBe(2);
    })
  );

  it.effect("refuses a Stale Write and leaves the Rev alone", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      yield* bumpRev(testDb, noun, ids[noun], 0);

      const error = yield* Effect.flip(bumpRev(testDb, noun, ids[noun], 0));

      expect(error._tag).toBe("StaleWriteError");
      expect(error).toMatchObject({
        noun,
        id: ids[noun],
        expectedRev: 0,
        currentRev: 1,
      });
      expect(yield* bumpRev(testDb, noun, ids[noun], 1)).toBe(2);
    })
  );

  it.effect("bumps an unchecked write whatever the Rev", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      yield* bumpRev(testDb, noun, ids[noun], 0);

      expect(yield* bumpRev(testDb, noun, ids[noun], "unchecked")).toBe(2);
    })
  );

  it.effect("passes a missing row through", () =>
    Effect.gen(function* () {
      yield* seed();

      expect(yield* bumpRev(testDb, noun, "missing", 0)).toBeNull();
      expect(yield* bumpRev(testDb, noun, "missing", "unchecked")).toBeNull();
    })
  );

  it.effect("rolls the bump back with a write that fails", () =>
    Effect.gen(function* () {
      const ids = yield* seed();

      yield* Effect.flip(
        withDbTransaction(testDb, (tx) =>
          Effect.gen(function* () {
            yield* bumpRev(tx, noun, ids[noun], 0);
            return yield* new WriteFailed();
          })
        )
      );

      expect(yield* bumpRev(testDb, noun, ids[noun], 0)).toBe(1);
    })
  );
});

describe("StaleWriteError", () => {
  it.effect("says the row changed elsewhere", () =>
    Effect.gen(function* () {
      const ids = yield* seed();
      yield* bumpRev(testDb, "video", ids.video, "unchecked");

      const error = yield* Effect.flip(bumpRev(testDb, "video", ids.video, 0));

      expect(error.message).toBe(
        "This Video changed elsewhere. Reload to see the latest."
      );
    })
  );
});
