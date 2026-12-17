import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { eq } from "drizzle-orm";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { PitchOperationsService } from "./db-pitch-operations.server.js";
import { ClipMockupOperationsService } from "./db-clip-mockup-operations.server.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
let layer: Layer.Layer<
  PitchOperationsService | ClipMockupOperationsService | ActingUser
>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  const drizzle = Layer.succeed(DrizzleService, DrizzleService.make(testDb));
  layer = Layer.mergeAll(
    ActingUser.test,
    PitchOperationsService.Default,
    ClipMockupOperationsService.Default
  ).pipe(Layer.provide(drizzle));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const pitchRow = (id: string) =>
  Effect.promise(() =>
    testDb.query.pitches.findFirst({ where: eq(schema.pitches.id, id) })
  );

const clipMockupRow = (id: string) =>
  Effect.promise(() =>
    testDb.query.clipMockups.findFirst({
      where: eq(schema.clipMockups.id, id),
    })
  );

describe("Pitch field saves (the Pitch page, priority and effort)", () => {
  it.effect("a save at the current Rev lands at the next one", () =>
    Effect.gen(function* () {
      const svc = yield* PitchOperationsService;
      const pitch = yield* svc.createPitch({ title: "Pitch" });
      expect(pitch.rev).toBe(0);

      yield* svc.updatePitchField(pitch.id, "priority", 1, 0);

      expect(yield* pitchRow(pitch.id)).toMatchObject({ priority: 1, rev: 1 });
    }).pipe(Effect.provide(layer))
  );

  it.effect("a stale save is refused and writes nothing", () =>
    Effect.gen(function* () {
      const svc = yield* PitchOperationsService;
      const pitch = yield* svc.createPitch({ title: "Pitch" });
      yield* svc.updatePitchField(pitch.id, "tweet", "first", 0);

      const error = yield* Effect.flip(
        svc.updatePitchField(pitch.id, "tweet", "second", 0)
      );

      expect(error).toMatchObject({
        _tag: "StaleWriteError",
        noun: "pitch",
        expectedRev: 0,
        currentRev: 1,
      });
      expect(yield* pitchRow(pitch.id)).toMatchObject({
        tweet: "first",
        rev: 1,
      });
    }).pipe(Effect.provide(layer))
  );

  it.effect("an unchecked save still bumps the Rev", () =>
    Effect.gen(function* () {
      const svc = yield* PitchOperationsService;
      const pitch = yield* svc.createPitch({ title: "Pitch" });
      yield* svc.updatePitchField(pitch.id, "effort", 2, 0);

      yield* svc.updatePitchField(pitch.id, "effort", 3, "unchecked");

      expect(yield* pitchRow(pitch.id)).toMatchObject({ effort: 3, rev: 2 });
    }).pipe(Effect.provide(layer))
  );
});

describe("Clip Mockup moves and archive", () => {
  it.effect("neither checks nor bumps the Rev", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() =>
        testDb.insert(schema.videos).values({
          id: "video-1",
          title: "video-1.mp4",
          originalFootagePath: "/footage/video-1",
        })
      );
      const svc = yield* ClipMockupOperationsService;
      const [first, second] = yield* svc.createClipMockups(
        "video-1",
        [
          { type: "clipMockup", line: "One", imagePath: "a.png" },
          { type: "clipMockup", line: "Two", imagePath: "b.png" },
        ],
        { type: "end" }
      );
      if (first === undefined || second === undefined) {
        throw new Error("expected two rows");
      }

      yield* svc.moveClipMockup(second.id, {
        type: "before",
        itemId: first.id,
      });
      expect(yield* clipMockupRow(second.id)).toMatchObject({ rev: 0 });

      yield* svc.archiveClipMockups([first.id]);
      expect(yield* clipMockupRow(first.id)).toMatchObject({
        archived: true,
        rev: 0,
      });
    }).pipe(Effect.provide(layer))
  );
});
