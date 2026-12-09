import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import * as schema from "@/db/schema";
import { createClipOperations } from "@cvm/core/services/db-clip-operations.server";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { LOCAL_MACHINE_ENV_KEY } from "./env";
import {
  buildWriteLayer,
  makeRun,
  one,
  seedWrite,
  stderrError,
  type RunResult,
  type WriteSeed,
} from "./cli-write-test-harness";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let s: WriteSeed;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  run = makeRun(buildWriteLayer(testDb));
  vi.stubEnv(LOCAL_MACHINE_ENV_KEY, "false");
});

afterAll(() => {
  vi.unstubAllEnvs();
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedWrite(testDb);
});

const film = async (
  videoId: string,
  file: string,
  daysAgo: number,
  seconds: number
) => {
  const [clip] = await Effect.runPromise(
    createClipOperations(testDb).appendClips({
      videoId,
      insertionPoint: { type: "start" },
      clips: [{ inputVideo: file, startTime: 0, endTime: seconds }],
    })
  );
  await testDb
    .update(schema.clips)
    .set({
      createdAt: sql`date_trunc('day', now()) - make_interval(days => ${daysAgo}::int) + interval '12 hours'`,
    })
    .where(eq(schema.clips.id, clip?.id ?? ""));
};

interface Window {
  from: string;
  to: string;
  minutes: Record<string, number>;
}
interface Stats {
  days: number;
  timeZone: string;
  current: Window;
  previous: Window;
}

describe("cvm footage stats", () => {
  it("prints Finished Minutes for both windows, by role, off the author's machine too", async () => {
    await run(["course", "update", "--role", "revenue", s.courseId]);
    await film(s.lessonVideoId, "paid.mp4", 1, 90);
    await film(s.standaloneActiveId, "free.mp4", 2, 30);
    const [pitchVideo] = await testDb
      .insert(schema.videos)
      .values({
        title: "pitch.mp4",
        originalFootagePath: "f.mp4",
        pitchId: s.pitchActiveId,
      })
      .returning();
    await film(pitchVideo?.id ?? "", "pitch.mp4", 3, 60);
    await film(s.standaloneActiveId, "older.mp4", 40, 48);

    const result = await run([
      "footage",
      "stats",
      "--days",
      "30",
      "--time-zone",
      "UTC",
    ]);

    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    const stats = one<Stats>(result.stdout);
    expect(stats).toMatchObject({
      days: 30,
      timeZone: "UTC",
      current: {
        minutes: { paid: 1.5, free: 0.5, internal: 1, unclassified: 0 },
      },
      previous: {
        minutes: { paid: 0, free: 0.8, internal: 0, unclassified: 0 },
      },
    });
    expect(stats.current.to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("reports a Course with no role as unclassified", async () => {
    await film(s.lessonVideoId, "lesson.mp4", 0, 120);

    const stats = one<Stats>(
      (await run(["footage", "stats", "--days", "7", "--time-zone", "UTC"]))
        .stdout
    );
    expect(stats.current.minutes).toEqual({
      paid: 0,
      free: 0,
      internal: 0,
      unclassified: 2,
    });
  });

  it("defaults to this machine's time zone", async () => {
    const stats = one<Stats>(
      (await run(["footage", "stats", "--days", "7"])).stdout
    );
    expect(stats.timeZone).toBe(
      Intl.DateTimeFormat().resolvedOptions().timeZone
    );
  });

  it("refuses a --days that is not a whole number from 1 to 366 (exit 3)", async () => {
    for (const days of ["0", "-1", "367", "1.5", "abc"]) {
      const result = await run(["footage", "stats", "--days", days]);
      expect(result.exitCode, days).toBe(3);
      expect(result.stdout, days).toBe("");
    }
  });

  it("refuses an unknown time zone (exit 3), naming it", async () => {
    const result = await run([
      "footage",
      "stats",
      "--days",
      "7",
      "--time-zone",
      "Mars/Olympus",
    ]);
    expect(result.exitCode).toBe(3);
    expect(result.stdout).toBe("");
    expect(stderrError<{ message: string }>(result.stderr).message).toContain(
      "Mars/Olympus"
    );
  });
});
