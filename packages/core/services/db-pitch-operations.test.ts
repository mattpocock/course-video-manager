import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { eq } from "drizzle-orm";
import { PitchOperationsService } from "./db-pitch-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import * as schema from "../db/schema.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
let testLayer: Layer.Layer<PitchOperationsService>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;

  testLayer = PitchOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, testDb as any))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

describe("createPitch", () => {
  it.effect("creates a pitch with default values", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      const pitch = yield* pitchOps.createPitch();

      expect(pitch.id).toEqual(expect.any(String));
      expect(pitch.title).toBe("");
      expect(pitch.description).toBe("");
      expect(pitch.contentPlan).toBe("");
      expect(pitch.youtubeTitle).toBe("");
      expect(pitch.youtubeThumbnailDescription).toBe("");
      expect(pitch.newsletterTitle).toBe("");
      expect(pitch.tweet).toBe("");
      expect(pitch.priority).toBe(2);
      expect(pitch.effort).toBe(2);
      expect(pitch.archived).toBe(false);
      expect(pitch.createdAt).toBeInstanceOf(Date);
      expect(pitch.updatedAt).toBeInstanceOf(Date);
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );
});

describe("listPitches", () => {
  it.effect(
    "returns all non-archived pitches sorted by priority asc then createdAt desc",
    () =>
      Effect.gen(function* () {
        const pitchOps = yield* PitchOperationsService;

        const p1 = yield* pitchOps.createPitch();
        yield* pitchOps.updatePitchField(p1.id, "title", "First", "unchecked");

        const p2 = yield* pitchOps.createPitch();
        yield* pitchOps.updatePitchField(p2.id, "title", "Second", "unchecked");

        const p3 = yield* pitchOps.createPitch();
        yield* pitchOps.updatePitchField(
          p3.id,
          "title",
          "Archived",
          "unchecked"
        );
        yield* pitchOps.updatePitchField(p3.id, "archived", true, "unchecked");

        const list = yield* pitchOps.listPitches();

        expect(list).toHaveLength(2);
        expect(list[0]!.title).toBe("Second");
        expect(list[1]!.title).toBe("First");
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("excludes pitches with empty titles", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;

      yield* pitchOps.createPitch();

      const p2 = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(
        p2.id,
        "title",
        "Has a title",
        "unchecked"
      );

      const list = yield* pitchOps.listPitches();
      expect(list).toHaveLength(1);
      expect(list[0]!.title).toBe("Has a title");
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );
});

describe("getPitch", () => {
  it.effect("fails with NotFoundError for missing id", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      const result = yield* pitchOps
        .getPitch("nonexistent-id")
        .pipe(Effect.flip);

      expect(result._tag).toBe("NotFoundError");
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );
});

describe("updatePitchField", () => {
  it.effect("updates only the named field and bumps updatedAt", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      const created = yield* pitchOps.createPitch();
      const originalUpdatedAt = created.updatedAt;

      const updated = yield* pitchOps.updatePitchField(
        created.id,
        "title",
        "New Title",
        "unchecked"
      );

      expect(updated.title).toBe("New Title");
      expect(updated.description).toBe("");
      expect(updated.updatedAt.getTime()).toBeGreaterThanOrEqual(
        originalUpdatedAt.getTime()
      );
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("fails with NotFoundError for non-existent pitch", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      const result = yield* pitchOps
        .updatePitchField("nonexistent-id", "title", "Nope", "unchecked")
        .pipe(Effect.flip);
      expect(result._tag).toBe("NotFoundError");
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("updating one field does not clobber another", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      const created = yield* pitchOps.createPitch();

      yield* pitchOps.updatePitchField(
        created.id,
        "title",
        "My Pitch",
        "unchecked"
      );
      yield* pitchOps.updatePitchField(
        created.id,
        "description",
        "A description",
        "unchecked"
      );
      yield* pitchOps.updatePitchField(
        created.id,
        "youtubeTitle",
        "YT Title",
        "unchecked"
      );

      const fetched = yield* pitchOps.getPitch(created.id);
      expect(fetched.title).toBe("My Pitch");
      expect(fetched.description).toBe("A description");
      expect(fetched.youtubeTitle).toBe("YT Title");
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );
});

describe("listPitches with filters", () => {
  it.effect("filters by priority", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;

      const p1 = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(p1.id, "title", "P1", "unchecked");
      yield* pitchOps.updatePitchField(p1.id, "priority", 1, "unchecked");

      const p2 = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(p2.id, "title", "P2", "unchecked");
      yield* pitchOps.updatePitchField(p2.id, "priority", 2, "unchecked");

      const p3 = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(p3.id, "title", "P3", "unchecked");
      yield* pitchOps.updatePitchField(p3.id, "priority", 3, "unchecked");

      const highOnly = yield* pitchOps.listPitches({ priority: [1] });
      expect(highOnly).toHaveLength(1);

      const highAndMed = yield* pitchOps.listPitches({ priority: [1, 2] });
      expect(highAndMed).toHaveLength(2);
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("filters by archived flag", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;

      const p1 = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(p1.id, "title", "Active", "unchecked");
      const p2 = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(p2.id, "title", "Archived", "unchecked");
      yield* pitchOps.updatePitchField(p2.id, "archived", true, "unchecked");

      const nonArchived = yield* pitchOps.listPitches({ archived: false });
      expect(nonArchived).toHaveLength(1);

      const archivedOnly = yield* pitchOps.listPitches({ archived: true });
      expect(archivedOnly).toHaveLength(1);
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("treats empty priority array as no priority filter", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;

      const p1 = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(p1.id, "title", "A", "unchecked");
      yield* pitchOps.updatePitchField(p1.id, "priority", 1, "unchecked");
      const p2 = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(p2.id, "title", "B", "unchecked");
      yield* pitchOps.updatePitchField(p2.id, "priority", 3, "unchecked");

      const list = yield* pitchOps.listPitches({ priority: [] });
      expect(list).toHaveLength(2);
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );
});

describe("deletePitch", () => {
  it.effect("removes the pitch row", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      const created = yield* pitchOps.createPitch();
      yield* pitchOps.deletePitch(created.id);

      const result = yield* pitchOps.getPitch(created.id).pipe(Effect.flip);
      expect(result._tag).toBe("NotFoundError");
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("does not error when deleting a non-existent pitch", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      yield* pitchOps.deletePitch("nonexistent-id");
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("sets pitchId to NULL on linked videos", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      const pitch = yield* pitchOps.createPitch();
      const [video] = yield* Effect.promise(() =>
        testDb
          .insert(schema.videos)
          .values({ title: "test-vid", originalFootagePath: "" })
          .returning()
      );

      yield* Effect.promise(() =>
        testDb
          .update(schema.videos)
          .set({ pitchId: pitch.id })
          .where(eq(schema.videos.id, video!.id))
      );

      yield* pitchOps.deletePitch(pitch.id);

      const updatedVideo = yield* Effect.promise(() =>
        testDb.query.videos.findFirst({
          where: eq(schema.videos.id, video!.id),
        })
      );
      expect(updatedVideo!.pitchId).toBeNull();
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );
});

describe("listPitchesWithVideos", () => {
  it.effect("returns pitches with their linked videos", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;

      const pitch = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(
        pitch.id,
        "title",
        "Has videos",
        "unchecked"
      );
      const video = yield* pitchOps.createVideoFromPitch(pitch.id);
      const bare = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(
        bare.id,
        "title",
        "No videos",
        "unchecked"
      );

      const list = yield* pitchOps.listPitchesWithVideos();
      expect(list).toHaveLength(2);
      const withVideos = list.find((p) => p.id === pitch.id)!;
      expect(withVideos.videos).toHaveLength(1);
      expect(withVideos.videos[0]!.id).toBe(video.id);
      expect(withVideos.videos[0]!.pitchId).toBe(pitch.id);
      // A pitch with no videos is still listed.
      expect(list.find((p) => p.id === bare.id)!.videos).toEqual([]);
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect(
    "includes clips relation for computing first frame thumbnails",
    () =>
      Effect.gen(function* () {
        const pitchOps = yield* PitchOperationsService;

        const pitch = yield* pitchOps.createPitch();
        yield* pitchOps.updatePitchField(
          pitch.id,
          "title",
          "With clips",
          "unchecked"
        );
        yield* pitchOps.createVideoFromPitch(pitch.id);

        const list = yield* pitchOps.listPitchesWithVideos();
        expect(list[0]!.videos[0]!.clips).toEqual([]);
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("excludes archived videos from results", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;

      const pitch = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(
        pitch.id,
        "title",
        "Has archived",
        "unchecked"
      );
      const video1 = yield* pitchOps.createVideoFromPitch(pitch.id);
      yield* pitchOps.createVideoFromPitch(pitch.id);
      yield* Effect.promise(() =>
        testDb
          .update(schema.videos)
          .set({ archived: true })
          .where(eq(schema.videos.id, video1.id))
      );

      const list = yield* pitchOps.listPitchesWithVideos();
      expect(list).toHaveLength(1);
      expect(list[0]!.videos).toHaveLength(1);
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );
});

describe("getPitchWithVideos", () => {
  it.effect("fails with NotFoundError for non-existent pitch", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      const result = yield* pitchOps
        .getPitchWithVideos("nonexistent-id")
        .pipe(Effect.flip);
      expect(result._tag).toBe("NotFoundError");
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("excludes archived videos", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;

      const pitch = yield* pitchOps.createPitch();
      const video = yield* pitchOps.createVideoFromPitch(pitch.id);
      yield* Effect.promise(() =>
        testDb
          .update(schema.videos)
          .set({ archived: true })
          .where(eq(schema.videos.id, video.id))
      );

      const result = yield* pitchOps.getPitchWithVideos(pitch.id);
      expect(result.videos).toHaveLength(0);
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("lists a Video's active Chapters in timeline order", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;

      const pitch = yield* pitchOps.createPitch();
      const video = yield* pitchOps.createVideoFromPitch(pitch.id);

      yield* Effect.promise(() =>
        testDb.insert(schema.chapters).values([
          { videoId: video.id, name: "Payoff", order: "a2" },
          { videoId: video.id, name: "Gone", order: "a1", archived: true },
          { videoId: video.id, name: "Hook", order: "a0" },
        ])
      );

      const result = yield* pitchOps.getPitchWithVideos(pitch.id);
      expect(result.videos[0]!.chapters.map((c) => c.name)).toEqual([
        "Hook",
        "Payoff",
      ]);
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );
});

describe("createVideoFromPitch", () => {
  it.effect("creates a standalone video with pitchId set", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      const pitch = yield* pitchOps.createPitch();
      const video = yield* pitchOps.createVideoFromPitch(pitch.id);

      expect(video.id).toEqual(expect.any(String));
      expect(video.pitchId).toBe(pitch.id);
      expect(video.lessonId).toBeNull();
      expect(video.title).toBe("");
      expect(video.originalFootagePath).toBe("");
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("fails with NotFoundError for non-existent pitch", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      const result = yield* pitchOps
        .createVideoFromPitch("nonexistent-pitch-id")
        .pipe(Effect.flip);
      expect(result._tag).toBe("NotFoundError");
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );
});
