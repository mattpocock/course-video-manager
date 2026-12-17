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

const worked = (
  activity: string,
  daysAgo: number,
  minutes: number,
  courseId: string | null = null,
  route: string | null = null,
  by: { branchId?: string; userId?: string } = {}
) =>
  testDb.execute(sql`
    INSERT INTO "course-video-manager_active_time_span"
      (id, activity, course_id, route, branch_id, user_id, started_at, ended_at)
    SELECT gen_random_uuid(), ${activity}, ${courseId}, ${route},
           ${by.branchId ?? null}, ${by.userId ?? null},
           noon, noon + make_interval(mins => ${minutes}::int)
    FROM (SELECT date_trunc('day', now()) - make_interval(days => ${daysAgo}::int)
                 + interval '12 hours' AS noon) AS day
  `);

const course = async (id: string, name: string, role: string | null) => {
  await testDb.execute(sql`
    INSERT INTO "course-video-manager_course" (id, name, role)
    VALUES (${id}, ${name}, ${role})
  `);
  return id;
};

const person = async (handle: string) => {
  const name = `${handle}-${crypto.randomUUID().slice(0, 8)}`;
  const id = crypto.randomUUID();
  await testDb.execute(sql`
    INSERT INTO "course-video-manager_user" (id, name, display_name, kind)
    VALUES (${id}, ${name}, ${name}, 'person')
  `);
  return { id, name };
};

const branch = async (courseId: string, name: string, ownerId?: string) => {
  const result = await testDb.execute<{ id: string }>(sql`
    INSERT INTO "course-video-manager_branch" (id, course_id, name, owner_id)
    VALUES (gen_random_uuid(), ${courseId}, ${name}, ${ownerId ?? null})
    ON CONFLICT (course_id, name) WHERE state = 'open'
      DO UPDATE SET name = EXCLUDED.name
    RETURNING id
  `);
  return result.rows[0]?.id ?? "";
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

describe("cvm active-time stats", () => {
  it("prints Active Time for both windows, by Activity, with a total, off the author's machine too", async () => {
    await worked("planning", 1, 90);
    await worked("animatic-review", 2, 30);
    await worked("editing", 3, 12);
    await worked("other", 4, 3);
    await worked("diagramming", 5, 6);
    await worked("video-review", 6, 7);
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
          videoReview: 7,
          animaticReview: 30,
          editing: 12,
          diagramming: 6,
          filming: 0,
          other: 3,
          total: 148,
        },
      },
      previous: {
        minutes: {
          planning: 48,
          videoReview: 0,
          animaticReview: 0,
          editing: 0,
          diagramming: 0,
          filming: 0,
          other: 0,
          total: 48,
        },
      },
    });
    expect(stats.current.to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(stats.previous.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("splits each window by Course with --by course, with its role, and the unattributed rest", async () => {
    const paid = await course("course-paid", "Paid Course", "revenue");
    const unset = await course("course-unset", "Unset Course", null);
    await worked("planning", 1, 30, paid);
    await worked("editing", 2, 12, paid);
    await worked("planning", 3, 18, unset);
    await worked("diagramming", 4, 6);
    await worked("planning", 40, 9, unset);

    const result = await run([
      "active-time",
      "stats",
      "--days",
      "30",
      "--time-zone",
      "UTC",
      "--by",
      "course",
    ]);

    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    const stats = one<
      Stats & {
        current: Window & {
          courses: Array<{
            courseId: string;
            name: string;
            role: string;
            minutes: Record<string, number>;
          }>;
          unattributed: { minutes: Record<string, number> };
        };
        previous: Window & { courses: unknown[] };
      }
    >(result.stdout);
    expect(stats.current.minutes.total).toBe(66);
    expect(
      stats.current.courses.map(({ courseId, name, role, minutes }) => ({
        courseId,
        name,
        role,
        planning: minutes.planning,
        editing: minutes.editing,
        total: minutes.total,
      }))
    ).toEqual([
      {
        courseId: paid,
        name: "Paid Course",
        role: "revenue",
        planning: 30,
        editing: 12,
        total: 42,
      },
      {
        courseId: unset,
        name: "Unset Course",
        role: "unclassified",
        planning: 18,
        editing: 0,
        total: 18,
      },
    ]);
    expect(stats.current.unattributed.minutes).toMatchObject({
      diagramming: 6,
      total: 6,
    });
    expect(stats.previous.courses).toMatchObject([
      { courseId: unset, minutes: { planning: 9 } },
    ]);
  });

  it("splits each window by route with --by route, most first, with spans that name none under null", async () => {
    await worked("planning", 1, 30, null, "/courses/:courseId");
    await worked("other", 2, 12, null, "/");
    await worked("planning", 3, 18, null, "/courses/:courseId");
    await worked("diagramming", 4, 6);

    const result = await run([
      "active-time",
      "stats",
      "--days",
      "30",
      "--time-zone",
      "UTC",
      "--by",
      "route",
    ]);

    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    const stats = one<
      Stats & {
        current: Window & {
          routes: Array<{
            route: string | null;
            minutes: Record<string, number>;
          }>;
        };
      }
    >(result.stdout);
    expect(stats.current).not.toHaveProperty("courses");
    expect(
      stats.current.routes.map(({ route, minutes }) => [route, minutes.total])
    ).toEqual([
      ["/courses/:courseId", 48],
      ["/", 12],
      [null, 6],
    ]);
  });

  it("splits each window by Branch with --by branch and by User with --by user, most first, with older spans as unknown", async () => {
    const courseId = await course("course-a", "Course A", null);
    const someone = await person("someone");
    const other = await person("other");
    const main = await branch(courseId, "main");
    const rework = await branch(courseId, "rework", someone.id);
    await worked("planning", 1, 30, courseId, null, {
      branchId: main,
      userId: other.id,
    });
    await worked("video-review", 2, 13, courseId, null, {
      branchId: rework,
      userId: someone.id,
    });
    await worked("planning", 3, 18, courseId, null, {
      branchId: rework,
      userId: someone.id,
    });
    await worked("other", 4, 6);
    const stats = async (by: string) => {
      const result = await run([
        "active-time",
        "stats",
        "--days",
        "30",
        "--time-zone",
        "UTC",
        "--by",
        by,
      ]);
      expect(result.stderr).toBe("");
      expect(result.exitCode).toBe(0);
      return one<
        Stats & {
          current: Window & {
            branches?: Array<{
              branchId: string | null;
              name: string;
              courseId: string | null;
              courseName: string | null;
              minutes: Record<string, number>;
            }>;
            users?: Array<{
              userId: string | null;
              name: string;
              minutes: Record<string, number>;
            }>;
          };
        }
      >(result.stdout);
    };

    const byBranch = await stats("branch");

    expect(byBranch.current.minutes.total).toBe(67);
    expect(byBranch.current).not.toHaveProperty("users");
    expect(
      byBranch.current.branches?.map(
        ({ branchId, name, courseId, courseName, minutes }) => ({
          branchId,
          name,
          courseId,
          courseName,
          planning: minutes.planning,
          videoReview: minutes.videoReview,
          other: minutes.other,
          total: minutes.total,
        })
      )
    ).toEqual([
      {
        branchId: rework,
        name: "rework",
        courseId,
        courseName: "Course A",
        planning: 18,
        videoReview: 13,
        other: 0,
        total: 31,
      },
      {
        branchId: main,
        name: "main",
        courseId,
        courseName: "Course A",
        planning: 30,
        videoReview: 0,
        other: 0,
        total: 30,
      },
      {
        branchId: null,
        name: "unknown",
        courseId: null,
        courseName: null,
        planning: 0,
        videoReview: 0,
        other: 6,
        total: 6,
      },
    ]);

    const byUser = await stats("user");

    expect(byUser.current).not.toHaveProperty("branches");
    expect(
      byUser.current.users?.map(({ userId, name, minutes }) => [
        userId,
        name,
        minutes.total,
      ])
    ).toEqual([
      [someone.id, someone.name, 31],
      [other.id, other.name, 30],
      [null, "unknown", 6],
    ]);
  });

  it("prints no Course or route split without --by", async () => {
    const stats = one<Record<string, Record<string, unknown>>>(
      (await run(["active-time", "stats", "--days", "7"])).stdout
    );
    expect(stats.current).not.toHaveProperty("courses");
    expect(stats.current).not.toHaveProperty("routes");
    expect(stats.current).not.toHaveProperty("branches");
    expect(stats.current).not.toHaveProperty("users");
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
