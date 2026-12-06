import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { BeatOperationsService } from "./db-beat-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  beatLearningGoals,
  beats,
  courses,
  courseVersions,
  learningGoals,
  sections,
  videos,
} from "../db/schema.js";
import { eq } from "drizzle-orm";
import { compareOrderStrings } from "../lib/sort-by-order.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";

let testDb: TestDb;
let testLayer: Layer.Layer<BeatOperationsService>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;

  testLayer = BeatOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, testDb as any))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const makeVideo = async (id: string) => {
  await testDb.insert(videos).values({
    id,
    title: `${id}.mp4`,
    originalFootagePath: `/footage/${id}`,
  });
};

/** A Learning Goal in its own freshly-made Section, for join-table tests. */
const makeLearningGoal = async (id: string, order = 1) => {
  const [course] = await testDb
    .insert(courses)
    .values({ name: `course-${id}` })
    .returning();
  const [version] = await testDb
    .insert(courseVersions)
    .values({ repoId: course!.id, name: "v1" })
    .returning();
  const [section] = await testDb
    .insert(sections)
    .values({ repoVersionId: version!.id, order: 1 })
    .returning();
  await testDb
    .insert(learningGoals)
    .values({ id, repoVersionId: section!.repoVersionId, order });
};

describe("createBeat", () => {
  it.effect("defaults to the definition kind with an empty title", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeVideo("video-1"));
      const beatOps = yield* BeatOperationsService;

      const beat = yield* beatOps.createBeat("video-1");

      expect(beat.kind).toBe("definition");
      expect(beat.title).toBe("");
      expect(beat.description).toBe("");
      expect(beat.videoId).toBe("video-1");
      expect(beat.order).toEqual(expect.any(String));
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("slots new beats at the end, in creation order", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeVideo("video-1"));
      const beatOps = yield* BeatOperationsService;

      const first = yield* beatOps.createBeat("video-1");
      const second = yield* beatOps.createBeat("video-1");
      const third = yield* beatOps.createBeat("video-1");

      expect(compareOrderStrings(first.order, second.order)).toBeLessThan(0);
      expect(compareOrderStrings(second.order, third.order)).toBeLessThan(0);

      const listed = yield* beatOps.listBeatsByVideoId("video-1");
      expect(listed.map((s) => s.id)).toEqual([first.id, second.id, third.id]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("inserts before the anchor beat when given beforeBeatId", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeVideo("video-1"));
      const beatOps = yield* BeatOperationsService;

      const first = yield* beatOps.createBeat("video-1");
      const third = yield* beatOps.createBeat("video-1");
      // Slot a new beat immediately before `third`.
      const second = yield* beatOps.createBeat("video-1", "quest", third.id);

      expect(compareOrderStrings(first.order, second.order)).toBeLessThan(0);
      expect(compareOrderStrings(second.order, third.order)).toBeLessThan(0);

      const listed = yield* beatOps.listBeatsByVideoId("video-1");
      expect(listed.map((s) => s.id)).toEqual([first.id, second.id, third.id]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("inserts at the front when the anchor is the first beat", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeVideo("video-1"));
      const beatOps = yield* BeatOperationsService;

      const first = yield* beatOps.createBeat("video-1");
      const zeroth = yield* beatOps.createBeat(
        "video-1",
        "definition",
        first.id
      );

      const listed = yield* beatOps.listBeatsByVideoId("video-1");
      expect(listed.map((s) => s.id)).toEqual([zeroth.id, first.id]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("fails when beforeBeatId does not exist", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeVideo("video-1"));
      const beatOps = yield* BeatOperationsService;

      const result = yield* beatOps
        .createBeat("video-1", "definition", "missing")
        .pipe(Effect.either);
      expect(result._tag).toBe("Left");
    }).pipe(Effect.provide(testLayer))
  );
});

describe("setBeatDescription", () => {
  it.effect("persists the description while preserving title and kind", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeVideo("video-1"));
      const beatOps = yield* BeatOperationsService;
      const created = yield* beatOps.createBeat("video-1", "quest");
      yield* beatOps.renameBeat(created.id, "Closures", "unchecked");

      const updated = yield* beatOps.setBeatDescription(
        created.id,
        "Explain the stack vs the heap before the demo.",
        "unchecked"
      );

      expect(updated.description).toBe(
        "Explain the stack vs the heap before the demo."
      );
      expect(updated.title).toBe("Closures");
      expect(updated.kind).toBe("quest");
    }).pipe(Effect.provide(testLayer))
  );
});

describe("setBeatLearningGoals", () => {
  it.effect("attaches the given Learning Goals", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeVideo("video-1"));
      yield* Effect.promise(() => makeLearningGoal("goal-1"));
      yield* Effect.promise(() => makeLearningGoal("goal-2"));
      const beatOps = yield* BeatOperationsService;
      const created = yield* beatOps.createBeat("video-1");

      const updated = yield* beatOps.setBeatLearningGoals(
        created.id,
        ["goal-1", "goal-2"],
        "unchecked"
      );

      expect(new Set(updated.learningGoalIds)).toEqual(
        new Set(["goal-1", "goal-2"])
      );
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("replaces the full set rather than appending", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeVideo("video-1"));
      yield* Effect.promise(() => makeLearningGoal("goal-1"));
      yield* Effect.promise(() => makeLearningGoal("goal-2"));
      const beatOps = yield* BeatOperationsService;
      const created = yield* beatOps.createBeat("video-1");
      yield* beatOps.setBeatLearningGoals(created.id, ["goal-1"], "unchecked");

      const updated = yield* beatOps.setBeatLearningGoals(
        created.id,
        ["goal-2"],
        "unchecked"
      );

      expect(updated.learningGoalIds).toEqual(["goal-2"]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("dedupes repeated ids", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeVideo("video-1"));
      yield* Effect.promise(() => makeLearningGoal("goal-1"));
      const beatOps = yield* BeatOperationsService;
      const created = yield* beatOps.createBeat("video-1");

      const updated = yield* beatOps.setBeatLearningGoals(
        created.id,
        ["goal-1", "goal-1"],
        "unchecked"
      );

      expect(updated.learningGoalIds).toEqual(["goal-1"]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("survives a cross-video move (the join keys on beatId)", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeVideo("video-1"));
      yield* Effect.promise(() => makeVideo("video-2"));
      yield* Effect.promise(() => makeLearningGoal("goal-1"));
      const beatOps = yield* BeatOperationsService;
      const created = yield* beatOps.createBeat("video-1");
      yield* beatOps.setBeatLearningGoals(created.id, ["goal-1"], "unchecked");

      const moved = yield* beatOps.moveBeat(created.id, "video-2", null);

      expect(moved.learningGoalIds).toEqual(["goal-1"]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "excludes an archived Learning Goal from learningGoalIds defensively, even with its join row left in place",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => makeVideo("video-1"));
        yield* Effect.promise(() => makeLearningGoal("goal-1"));
        const beatOps = yield* BeatOperationsService;
        const created = yield* beatOps.createBeat("video-1");
        yield* beatOps.setBeatLearningGoals(
          created.id,
          ["goal-1"],
          "unchecked"
        );

        // Simulate a Learning Goal archived without its join row cleaned up.
        yield* Effect.promise(() =>
          testDb
            .update(learningGoals)
            .set({ archived: true })
            .where(eq(learningGoals.id, "goal-1"))
        );

        const fetched = yield* beatOps.getBeatById(created.id);
        expect(fetched.learningGoalIds).toEqual([]);
      }).pipe(Effect.provide(testLayer))
  );
});

describe("deleteBeat", () => {
  it.effect("archives the beat instead of hard-deleting", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeVideo("video-1"));
      const beatOps = yield* BeatOperationsService;
      const created = yield* beatOps.createBeat("video-1");

      yield* beatOps.deleteBeat(created.id);

      // Archived beats are excluded from listing
      const remaining = yield* beatOps.listBeatsByVideoId("video-1");
      expect(remaining).toHaveLength(0);

      // But the row still exists in the database
      const row = yield* Effect.promise(() =>
        testDb.query.beats.findFirst({
          where: eq(beats.id, created.id),
        })
      );
      expect(row).toBeDefined();
      expect(row!.archived).toBe(true);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "removes the beat's beatLearningGoals join rows (no dangling reference left behind)",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => makeVideo("video-1"));
        yield* Effect.promise(() => makeLearningGoal("goal-1"));
        const beatOps = yield* BeatOperationsService;
        const created = yield* beatOps.createBeat("video-1");
        yield* beatOps.setBeatLearningGoals(
          created.id,
          ["goal-1"],
          "unchecked"
        );

        yield* beatOps.deleteBeat(created.id);

        const joins = yield* Effect.promise(() =>
          testDb.query.beatLearningGoals.findMany({
            where: eq(beatLearningGoals.beatId, created.id),
          })
        );
        expect(joins).toHaveLength(0);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "does not disturb another beat's link to the same Learning Goal",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => makeVideo("video-1"));
        yield* Effect.promise(() => makeLearningGoal("goal-1"));
        const beatOps = yield* BeatOperationsService;
        const a = yield* beatOps.createBeat("video-1");
        const b = yield* beatOps.createBeat("video-1");
        yield* beatOps.setBeatLearningGoals(a.id, ["goal-1"], "unchecked");
        yield* beatOps.setBeatLearningGoals(b.id, ["goal-1"], "unchecked");

        yield* beatOps.deleteBeat(a.id);

        const remaining = yield* Effect.promise(() =>
          testDb.query.beatLearningGoals.findMany({
            where: eq(beatLearningGoals.learningGoalId, "goal-1"),
          })
        );
        expect(remaining.map((j) => j.beatId)).toEqual([b.id]);
      }).pipe(Effect.provide(testLayer))
  );
});

describe("moveBeat", () => {
  it.effect("reorders within a video, producing a key between neighbours", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeVideo("video-1"));
      const beatOps = yield* BeatOperationsService;
      const a = yield* beatOps.createBeat("video-1");
      const b = yield* beatOps.createBeat("video-1");
      const c = yield* beatOps.createBeat("video-1");

      // Move c to sit before b → order a, c, b.
      yield* beatOps.moveBeat(c.id, "video-1", b.id);

      const listed = yield* beatOps.listBeatsByVideoId("video-1");
      expect(listed.map((s) => s.id)).toEqual([a.id, c.id, b.id]);
      const moved = listed.find((s) => s.id === c.id)!;
      expect(compareOrderStrings(a.order, moved.order)).toBeLessThan(0);
      expect(compareOrderStrings(moved.order, b.order)).toBeLessThan(0);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("appends to the end when beforeBeatId is null", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeVideo("video-1"));
      const beatOps = yield* BeatOperationsService;
      const a = yield* beatOps.createBeat("video-1");
      const b = yield* beatOps.createBeat("video-1");

      yield* beatOps.moveBeat(a.id, "video-1", null);

      const listed = yield* beatOps.listBeatsByVideoId("video-1");
      expect(listed.map((s) => s.id)).toEqual([b.id, a.id]);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "reassigns videoId and orders within the target on cross-video move",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => makeVideo("video-1"));
        yield* Effect.promise(() => makeVideo("video-2"));
        const beatOps = yield* BeatOperationsService;
        const a = yield* beatOps.createBeat("video-1");
        const d = yield* beatOps.createBeat("video-2");

        // Move a into video-2, before d → video-2: [a, d]; video-1 empty.
        const moved = yield* beatOps.moveBeat(a.id, "video-2", d.id);

        expect(moved.videoId).toBe("video-2");
        const v1 = yield* beatOps.listBeatsByVideoId("video-1");
        const v2 = yield* beatOps.listBeatsByVideoId("video-2");
        expect(v1).toHaveLength(0);
        expect(v2.map((s) => s.id)).toEqual([a.id, d.id]);
      }).pipe(Effect.provide(testLayer))
  );
});
