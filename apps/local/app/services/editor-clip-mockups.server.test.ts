import os from "node:os";
import nodePath from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { eq } from "drizzle-orm";
import { NodeContext } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import * as schema from "@/db/schema";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { loadClipMockupsSignature } from "./editor-clip-mockups.server";
import { ActingUser } from "@cvm/core/services/acting-user";

let testDb: TestDb;

beforeAll(async () => {
  vi.stubEnv("STORAGE_ROOTS", nodePath.join(os.tmpdir(), "cvm-no-such-root"));
  testDb = (await createTestDb()).testDb;
});

afterAll(() => {
  vi.unstubAllEnvs();
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    | VideoOperationsService
    | ClipOperationsService
    | DrizzleService
    | NodeContext.NodeContext
  >
) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(
          ActingUser.test,
          VideoOperationsService.Default,
          ClipOperationsService.Default,
          NodeContext.layer
        ).pipe(
          Layer.provideMerge(
            Layer.succeed(DrizzleService, DrizzleService.make(testDb))
          )
        )
      )
    )
  );

const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("insert returned no row");
  return row;
};

const seed = async () => {
  const video = only(
    await testDb
      .insert(schema.videos)
      .values({ title: "Video", originalFootagePath: "/footage" })
      .returning()
  );
  const addMockup = async (order: string) =>
    only(
      await testDb
        .insert(schema.clipMockups)
        .values({
          videoId: video.id,
          line: "A line",
          imagePath: "frame.png",
          voiceStatus: "pending",
          order,
        })
        .returning()
    );
  const mockup = await addMockup("a1");
  const change = (values: Partial<typeof schema.clipMockups.$inferInsert>) =>
    testDb
      .update(schema.clipMockups)
      .set(values)
      .where(eq(schema.clipMockups.id, mockup.id));
  const signature = () => run(loadClipMockupsSignature(video.id));
  return { video, addMockup, change, signature };
};

describe("the signature of a Video's Clip Mockups", () => {
  it("stays the same while they do, whatever the Clips do", async () => {
    const { video, signature } = await seed();
    const before = await signature();

    await run(
      Effect.flatMap(ClipOperationsService, (clipOps) =>
        clipOps.createClip({
          videoId: video.id,
          videoFilename: "take.mp4",
          sourceStartTime: 0,
          sourceEndTime: 5,
          text: "said",
          transcriptWords: [],
          beforeItemId: null,
        })
      ).pipe(Effect.provide(ActingUser.test))
    );

    expect(await signature()).toBe(before);
  });

  it.each([
    ["rewritten line", { line: "A better line" }],
    ["redrawn frame", { imagePath: "redrawn.png" }],
    ["move", { order: "a9" }],
    ["delete", { archived: true }],
    ["failed voice", { voiceStatus: "failed", voiceError: "no GPU" }],
    [
      "finished voice",
      { voiceStatus: "ready", audioPath: "voice.wav", durationSeconds: 4 },
    ],
  ] as const)("changes on a %s", async (_, values) => {
    const { change, signature } = await seed();
    const before = await signature();

    await change(values);

    expect(await signature()).not.toBe(before);
  });

  it("changes on a new Clip Mockup", async () => {
    const { addMockup, signature } = await seed();
    const before = await signature();

    await addMockup("a2");

    expect(await signature()).not.toBe(before);
  });
});
