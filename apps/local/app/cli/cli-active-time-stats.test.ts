import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { sql } from "drizzle-orm";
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
  stderrError,
  type RunResult,
} from "./cli-write-test-harness";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;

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
});

const worked = (activity: string, daysAgo: number, minutes: number) =>
  testDb.execute(sql`
    INSERT INTO "course-video-manager_active_time_span"
      (id, activity, started_at, ended_at)
    SELECT gen_random_uuid(), ${activity}, noon, noon + make_interval(mins => ${minutes}::int)
    FROM (SELECT date_trunc('day', now()) - make_interval(days => ${daysAgo}::int)
                 + interval '12 hours' AS noon) AS day
  `);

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

describe("cvm active-time stats", () => {
  it("prints Active Time for both windows, by Activity, with a total, off the author's machine too", async () => {
    await worked("planning", 1, 90);
    await worked("animatic-review", 2, 30);
    await worked("editing", 3, 12);
    await worked("other", 4, 3);
    await worked("planning", 40, 48);

    const result = await run([
      "active-time",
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
        minutes: {
          planning: 90,
          animaticReview: 30,
          editing: 12,
          filming: 0,
          other: 3,
          total: 135,
        },
      },
      previous: {
        minutes: {
          planning: 48,
          animaticReview: 0,
          editing: 0,
          filming: 0,
          other: 0,
          total: 48,
        },
      },
    });
    expect(stats.current.to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(stats.previous.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("defaults to UK time, whatever this machine's zone", async () => {
    const stats = one<Stats>(
      (await run(["active-time", "stats", "--days", "7"])).stdout
    );
    expect(stats.timeZone).toBe("Europe/London");
  });

  it("refuses a --days that is not a whole number from 1 to 366 (exit 3)", async () => {
    for (const days of ["0", "-1", "367", "1.5", "abc"]) {
      const result = await run(["active-time", "stats", "--days", days]);
      expect(result.exitCode, days).toBe(3);
      expect(result.stdout, days).toBe("");
    }
  });

  it("refuses an unknown time zone (exit 3), naming it", async () => {
    const result = await run([
      "active-time",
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
