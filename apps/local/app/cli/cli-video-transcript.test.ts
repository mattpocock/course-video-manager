import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import * as schema from "@/db/schema";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import {
  buildWriteLayer,
  makeRun,
  one,
  seedWrite,
  type RunResult,
  type WriteSeed,
} from "./cli-write-test-harness";
import { ActingUser } from "@cvm/core/services/acting-user";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let s: WriteSeed;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  run = makeRun(buildWriteLayer(testDb));
});

const insertClip = (videoId: string, text: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const clips = yield* ClipOperationsService;
      return yield* clips.createClip({
        videoId,
        videoFilename: "x.mp4",
        sourceStartTime: 0,
        sourceEndTime: 1,
        text,
        transcriptWords: [],
        beforeItemId: null,
      });
    }).pipe(
      Effect.provide(
        ClipOperationsService.Default.pipe(
          Layer.provide(
            Layer.succeed(DrizzleService, DrizzleService.make(testDb))
          )
        )
      ),
      Effect.provide(ActingUser.test)
    )
  );

beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedWrite(testDb);
  const videoId = s.lessonVideoId;
  await testDb
    .insert(schema.chapters)
    .values({ videoId, name: "Setup", order: "a0" });
  const opened = await insertClip(videoId, "I opened the repo.");
  await testDb
    .insert(schema.chapters)
    .values({ videoId, name: "Fix", order: `${opened.order}V` });
  const bug = await insertClip(videoId, "Here's the bug.");
  const archivedTake = await insertClip(videoId, "Archived take.");
  await testDb
    .update(schema.clips)
    .set({ archived: true })
    .where(eq(schema.clips.id, archivedTake.id));
  await testDb.insert(schema.clipMockups).values(
    [
      { line: "Run the tests.", order: `${opened.order}G` },
      { line: "Fix it.", order: `${bug.order}V` },
      { line: "Deleted plan.", order: `${bug.order}W`, archived: true },
    ].map((m, i) => ({ ...m, videoId, imagePath: `${i}.png` }))
  );
});

interface TranscriptOut {
  transcript: string;
  wordCount: number;
  items: unknown[];
}

const transcript = async (...flags: string[]) => {
  const r = await run(["video", "transcript", ...flags, s.lessonVideoId]);
  expect(r.stderr).toBe("");
  expect(r.exitCode).toBe(0);
  return one<TranscriptOut>(r.stdout);
};

describe("video transcript", () => {
  it("is filmed words only by default", async () => {
    const out = await transcript();

    expect(out.items).toEqual([
      { type: "section", name: "Setup" },
      { type: "clip", text: "I opened the repo." },
      { type: "section", name: "Fix" },
      { type: "clip", text: "Here's the bug." },
    ]);
    expect(out.transcript).toBe(
      "## Setup\n\nI opened the repo.\n\n## Fix\n\nHere's the bug."
    );
    expect(out.wordCount).toBe(11);
  });

  it("--with-clip-mockups interleaves each active Mockup's line, in timeline order", async () => {
    const out = await transcript("--with-clip-mockups");

    expect(out.items).toEqual([
      { type: "section", name: "Setup" },
      { type: "clip", text: "I opened the repo." },
      { type: "clipMockup", line: "Run the tests." },
      { type: "section", name: "Fix" },
      { type: "clip", text: "Here's the bug." },
      { type: "clipMockup", line: "Fix it." },
    ]);
    expect(out.transcript).toBe(
      "## Setup\n\nI opened the repo. Run the tests.\n\n## Fix\n\nHere's the bug. Fix it."
    );
    expect(out.wordCount).toBe(16);
  });
});
