import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { PitchOperationsService } from "./db-pitch-operations.server.js";
import { DeliverableOperationsService } from "./db-deliverable-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import * as schema from "../db/schema.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";

let testDb: TestDb;
let testLayer: Layer.Layer<
  PitchOperationsService | DeliverableOperationsService
>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;

  testLayer = Layer.mergeAll(
    PitchOperationsService.Default,
    DeliverableOperationsService.Default
  ).pipe(Layer.provide(Layer.succeed(DrizzleService, testDb as any)));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

async function seedDeliverable(
  db: TestDb,
  overrides: { status?: string } = {}
) {
  const [d] = await db
    .insert(schema.deliverables)
    .values({
      title: "Test deliverable",
      date: "2026-06-01",
      status: overrides.status ?? "planned",
    })
    .returning();
  return d!;
}

async function linkPitchToDeliverable(
  db: TestDb,
  pitchId: string,
  deliverableId: string
) {
  await db
    .insert(schema.deliverablesPitches)
    .values({ pitchId, deliverableId });
}

describe("state derivation via listPitches", () => {
  it.effect("pitch with no linked deliverable → idle", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      const p = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(
        p.id,
        "title",
        "Idle pitch",
        "unchecked"
      );

      const list = yield* pitchOps.listPitches();
      expect(list).toHaveLength(1);
      expect(list[0]!.state).toBe("idle");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("pitch with one planned deliverable → scheduled", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      const pitch = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(
        pitch.id,
        "title",
        "Scheduled pitch",
        "unchecked"
      );
      const del = yield* Effect.promise(() =>
        seedDeliverable(testDb, { status: "planned" })
      );
      yield* Effect.promise(() =>
        linkPitchToDeliverable(testDb, pitch.id, del.id)
      );

      const list = yield* pitchOps.listPitches();
      expect(list[0]!.state).toBe("scheduled");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("pitch with one done deliverable → shipped", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      const pitch = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(
        pitch.id,
        "title",
        "Shipped pitch",
        "unchecked"
      );
      const del = yield* Effect.promise(() =>
        seedDeliverable(testDb, { status: "done" })
      );
      yield* Effect.promise(() =>
        linkPitchToDeliverable(testDb, pitch.id, del.id)
      );

      const list = yield* pitchOps.listPitches();
      expect(list[0]!.state).toBe("shipped");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("pitch with one done + one planned deliverable → scheduled", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      const pitch = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(
        pitch.id,
        "title",
        "Mixed pitch",
        "unchecked"
      );
      const d1 = yield* Effect.promise(() =>
        seedDeliverable(testDb, { status: "done" })
      );
      const d2 = yield* Effect.promise(() =>
        seedDeliverable(testDb, { status: "planned" })
      );
      yield* Effect.promise(() =>
        linkPitchToDeliverable(testDb, pitch.id, d1.id)
      );
      yield* Effect.promise(() =>
        linkPitchToDeliverable(testDb, pitch.id, d2.id)
      );

      const list = yield* pitchOps.listPitches();
      expect(list[0]!.state).toBe("scheduled");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("pitch with all cancelled deliverables → shipped", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      const pitch = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(
        pitch.id,
        "title",
        "Cancelled pitch",
        "unchecked"
      );
      const del = yield* Effect.promise(() =>
        seedDeliverable(testDb, { status: "cancelled" })
      );
      yield* Effect.promise(() =>
        linkPitchToDeliverable(testDb, pitch.id, del.id)
      );

      const list = yield* pitchOps.listPitches();
      expect(list[0]!.state).toBe("shipped");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("default state filter returns idle + scheduled only", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;

      const pIdle = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(pIdle.id, "title", "Idle", "unchecked");

      const pScheduled = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(
        pScheduled.id,
        "title",
        "Scheduled",
        "unchecked"
      );
      const d1 = yield* Effect.promise(() =>
        seedDeliverable(testDb, { status: "planned" })
      );
      yield* Effect.promise(() =>
        linkPitchToDeliverable(testDb, pScheduled.id, d1.id)
      );

      const pShipped = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(
        pShipped.id,
        "title",
        "Shipped",
        "unchecked"
      );
      const d2 = yield* Effect.promise(() =>
        seedDeliverable(testDb, { status: "done" })
      );
      yield* Effect.promise(() =>
        linkPitchToDeliverable(testDb, pShipped.id, d2.id)
      );

      const list = yield* pitchOps.listPitches({
        state: ["idle", "scheduled"],
      });
      expect(list).toHaveLength(2);
      const titles = list.map((p) => p.title);
      expect(titles).toContain("Idle");
      expect(titles).toContain("Scheduled");
      expect(titles).not.toContain("Shipped");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("state filter for shipped includes shipped pitches", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;

      const pIdle2 = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(pIdle2.id, "title", "Idle", "unchecked");

      const pShipped = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(
        pShipped.id,
        "title",
        "Shipped",
        "unchecked"
      );
      const del = yield* Effect.promise(() =>
        seedDeliverable(testDb, { status: "done" })
      );
      yield* Effect.promise(() =>
        linkPitchToDeliverable(testDb, pShipped.id, del.id)
      );

      const list = yield* pitchOps.listPitches({
        state: ["shipped"],
      });
      expect(list).toHaveLength(1);
      expect(list[0]!.title).toBe("Shipped");
    }).pipe(Effect.provide(testLayer))
  );
});

describe("state derivation via listPitchesWithVideos", () => {
  it.effect("attaches state alongside videos", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;

      const pitch = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(
        pitch.id,
        "title",
        "With video",
        "unchecked"
      );
      yield* pitchOps.createVideoFromPitch(pitch.id);
      const del = yield* Effect.promise(() =>
        seedDeliverable(testDb, { status: "planned" })
      );
      yield* Effect.promise(() =>
        linkPitchToDeliverable(testDb, pitch.id, del.id)
      );

      const list = yield* pitchOps.listPitchesWithVideos();
      expect(list).toHaveLength(1);
      expect(list[0]!.state).toBe("scheduled");
      expect(list[0]!.videos).toHaveLength(1);
    }).pipe(Effect.provide(testLayer))
  );
});

describe("state derivation via getPitchWithVideos", () => {
  it.effect("derives state from linked deliverables", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;

      const pitch = yield* pitchOps.createPitch();
      const del = yield* Effect.promise(() =>
        seedDeliverable(testDb, { status: "done" })
      );
      yield* Effect.promise(() =>
        linkPitchToDeliverable(testDb, pitch.id, del.id)
      );

      const result = yield* pitchOps.getPitchWithVideos(pitch.id);
      expect(result.state).toBe("shipped");
    }).pipe(Effect.provide(testLayer))
  );
});

describe("archived deliverables are excluded from state derivation", () => {
  it.effect(
    "pitch whose only deliverable is archived → idle, not scheduled",
    () =>
      Effect.gen(function* () {
        const pitchOps = yield* PitchOperationsService;
        const deliverableOps = yield* DeliverableOperationsService;

        const pitch = yield* pitchOps.createPitch();
        yield* pitchOps.updatePitchField(
          pitch.id,
          "title",
          "Emptied pitch",
          "unchecked"
        );
        const del = yield* Effect.promise(() =>
          seedDeliverable(testDb, { status: "planned" })
        );
        yield* Effect.promise(() =>
          linkPitchToDeliverable(testDb, pitch.id, del.id)
        );

        yield* deliverableOps.archiveDeliverable(del.id);

        const list = yield* pitchOps.listPitches();
        expect(list[0]!.state).toBe("idle");
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "pitch whose only done deliverable is archived stays under the default idle+scheduled filter",
    () =>
      Effect.gen(function* () {
        const pitchOps = yield* PitchOperationsService;
        const deliverableOps = yield* DeliverableOperationsService;

        const pitch = yield* pitchOps.createPitch();
        yield* pitchOps.updatePitchField(
          pitch.id,
          "title",
          "Not deleted",
          "unchecked"
        );
        const del = yield* Effect.promise(() =>
          seedDeliverable(testDb, { status: "done" })
        );
        yield* Effect.promise(() =>
          linkPitchToDeliverable(testDb, pitch.id, del.id)
        );

        yield* deliverableOps.archiveDeliverable(del.id);

        const list = yield* pitchOps.listPitches({
          state: ["idle", "scheduled"],
        });
        expect(list.map((p) => p.title)).toContain("Not deleted");
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "an archived deliverable no longer holds a pitch out of shipped",
    () =>
      Effect.gen(function* () {
        const pitchOps = yield* PitchOperationsService;
        const deliverableOps = yield* DeliverableOperationsService;

        const pitch = yield* pitchOps.createPitch();
        const done = yield* Effect.promise(() =>
          seedDeliverable(testDb, { status: "done" })
        );
        const planned = yield* Effect.promise(() =>
          seedDeliverable(testDb, { status: "planned" })
        );
        yield* Effect.promise(() =>
          linkPitchToDeliverable(testDb, pitch.id, done.id)
        );
        yield* Effect.promise(() =>
          linkPitchToDeliverable(testDb, pitch.id, planned.id)
        );

        yield* deliverableOps.archiveDeliverable(planned.id);

        const result = yield* pitchOps.getPitchWithVideos(pitch.id);
        expect(result.state).toBe("shipped");
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("listPitchesWithVideos ignores archived deliverables too", () =>
    Effect.gen(function* () {
      const pitchOps = yield* PitchOperationsService;
      const deliverableOps = yield* DeliverableOperationsService;

      const pitch = yield* pitchOps.createPitch();
      yield* pitchOps.updatePitchField(
        pitch.id,
        "title",
        "With video",
        "unchecked"
      );
      yield* pitchOps.createVideoFromPitch(pitch.id);
      const del = yield* Effect.promise(() =>
        seedDeliverable(testDb, { status: "planned" })
      );
      yield* Effect.promise(() =>
        linkPitchToDeliverable(testDb, pitch.id, del.id)
      );

      yield* deliverableOps.archiveDeliverable(del.id);

      const list = yield* pitchOps.listPitchesWithVideos();
      expect(list[0]!.state).toBe("idle");
    }).pipe(Effect.provide(testLayer))
  );
});
