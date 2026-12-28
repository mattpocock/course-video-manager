import { onFixtureBranch } from "@/test-utils/fixture-branch";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Effect, Layer } from "effect";
import { and, eq, inArray } from "drizzle-orm";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { DrizzleService } from "@/services/drizzle-service.server";
import { JobOperationsService } from "@cvm/core/services/db-job-operations.server";
import { ClipMockupVoiceOperationsService } from "@/services/db-clip-mockup-voice-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import * as schema from "@cvm/core/db/schema";
import { seedDraft } from "@/test-utils/autofill-service-test-setup";
import { sweepUnqueuedVoices } from "./clip-mockup-voice-sweep";
import { ActingUser } from "@cvm/core/services/acting-user";

// ===========================================================================
// A copied Clip Mockup is a new row, with a new id, that no voice Job names:
// copying a Version (or a Course, or a Video) must not leave one `pending`
// for ever. A ready one carries its WAV across; the Sidecar's sweep queues a
// Job for a pending one. A failed one stays failed: a voice never re-queues
// on its own, only on the author's `cvm clip-mockup update`.
// ===========================================================================

let testDb: TestDb;
let layer: Layer.Layer<
  | JobOperationsService
  | ClipMockupVoiceOperationsService
  | CommitOperationsService
>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  layer = Layer.mergeAll(
    JobOperationsService.Default,
    ClipMockupVoiceOperationsService.Default,
    CommitOperationsService.Default
  ).pipe(Layer.provide(Layer.succeed(DrizzleService, testDb as never)));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    | JobOperationsService
    | ClipMockupVoiceOperationsService
    | CommitOperationsService
    | ActingUser
  >
) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(Layer.merge(layer, ActingUser.test)))
  );

describe("copying a Version's Clip Mockups", () => {
  it("keeps a ready voice's WAV and a failed one failed in the Commit, and voices only the Draft's pending one", async () => {
    const { courseId, videoIds } = await seedDraft(testDb, [
      { path: "01-intro", videos: [{}] },
    ]);
    const videoId = Object.values(videoIds)[0]!;
    const draftMockups = await testDb
      .insert(schema.clipMockups)
      .values([
        {
          videoId,
          line: "Voiced already.",
          imagePath: "a.png",
          audioPath: "speech-a.wav",
          durationSeconds: 2,
          voiceStatus: "ready",
          order: "a0",
        },
        {
          videoId,
          line: "Still being voiced.",
          imagePath: "b.png",
          voiceStatus: "pending",
          order: "a1",
        },
        {
          videoId,
          line: "Gave up on.",
          imagePath: "c.png",
          voiceStatus: "failed",
          voiceError: "Kokoro refused",
          order: "a2",
        },
      ])
      .returning();
    const draftPending = draftMockups.find(
      (m) => m.line === "Still being voiced."
    );
    if (!draftPending) throw new Error("seeded no pending Clip Mockup");

    const { commit } = await run(
      onFixtureBranch(
        Effect.flatMap(CommitOperationsService, (ops) =>
          ops.commitDraft({
            courseId: courseId,
            name: "v1",
            description: "",
          })
        )
      )
    );
    await run(sweepUnqueuedVoices);

    const copied = await testDb
      .select({
        id: schema.clipMockups.id,
        line: schema.clipMockups.line,
        voiceStatus: schema.clipMockups.voiceStatus,
        audioPath: schema.clipMockups.audioPath,
        voiceError: schema.clipMockups.voiceError,
      })
      .from(schema.clipMockups)
      .innerJoin(
        schema.videos,
        eq(schema.videos.id, schema.clipMockups.videoId)
      )
      .innerJoin(schema.lessons, eq(schema.lessons.id, schema.videos.lessonId))
      .innerJoin(
        schema.sections,
        eq(schema.sections.id, schema.lessons.sectionId)
      )
      .where(eq(schema.sections.commitId, commit.id));
    const ready = copied.find((r) => r.line === "Voiced already.")!;
    const pending = copied.find((r) => r.line === "Still being voiced.")!;
    const failed = copied.find((r) => r.line === "Gave up on.")!;

    expect(ready).toMatchObject({
      voiceStatus: "ready",
      audioPath: "speech-a.wav",
    });
    expect(failed).toMatchObject({
      voiceStatus: "failed",
      voiceError: "Kokoro refused",
    });
    const live = await testDb
      .select({ params: schema.jobs.params })
      .from(schema.jobs)
      .where(
        and(
          eq(schema.jobs.kind, "clip-mockup-voice"),
          inArray(schema.jobs.status, ["queued", "running"])
        )
      );
    expect(pending.voiceStatus).toBe("pending");
    expect(live.map((j) => j.params)).toEqual([
      {
        clipMockupIds: [draftPending.id],
        lines: { [draftPending.id]: "Still being voiced." },
      },
    ]);
  });
});
