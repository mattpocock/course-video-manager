import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import * as schema from "../db/schema.js";
import { FIXTURE_BRANCH } from "../test-utils/fixture-branch.js";
import type { Activity } from "../features/active-time/activity.js";
import { zonedToEpochMs } from "../features/time/london-time.js";
import {
  getActiveTimeByActivity,
  recordActiveTimeSpans,
} from "./db-active-time.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";

let testDb: TestDb;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const LONDON = "Europe/London";
const MINUTE = 60_000;
const london = (...fields: number[]) => zonedToEpochMs(fields, LONDON);
const NOW_MS = london(2026, 12, 10, 12, 0, 0);

const record = (
  nowMs: number,
  spans: ReadonlyArray<{
    id?: string;
    activity: Activity;
    courseId?: string | null;
    videoId?: string | null;
    route?: string | null;
    startedAgoMs: number;
    endedAgoMs: number;
  }>,
  userId: string | null = null
) =>
  Effect.runPromise(
    recordActiveTimeSpans(testDb, {
      nowMs,
      userId,
      spans: spans.map((span) => ({
        id: crypto.randomUUID(),
        courseId: null,
        videoId: null,
        route: null,
        ...span,
      })),
    })
  );

const span = (
  activity: Activity,
  fromMs: number,
  toMs: number,
  subject: { courseId?: string; videoId?: string; route?: string } = {},
  userId: string | null = null
) =>
  record(
    toMs,
    [{ activity, startedAgoMs: toMs - fromMs, endedAgoMs: 0, ...subject }],
    userId
  );

const seedCourse = async (
  name: string,
  role: "revenue" | "audience" | "internal" | null = null
) => {
  const [course] = await testDb
    .insert(schema.courses)
    .values({ name, role })
    .returning();
  if (!course) throw new Error("no course");
  const [draft] = await testDb
    .insert(schema.commits)
    .values({ repoId: course.id, name: "Draft" })
    .returning();
  const [section] = await testDb
    .insert(schema.sections)
    .values({ commitId: draft?.id ?? "", order: 1 })
    .returning();
  const [lesson] = await testDb
    .insert(schema.lessons)
    .values({ sectionId: section?.id ?? "", order: 1 })
    .returning();
  const [video] = await testDb
    .insert(schema.videos)
    .values({ lessonId: lesson?.id, title: "V", originalFootagePath: "/f" })
    .returning();
  return { courseId: course.id, videoId: video?.id ?? "" };
};

const storedSubjects = async () =>
  (await testDb.select().from(schema.activeTimeSpans)).map((row) => ({
    courseId: row.courseId,
    videoId: row.videoId,
  }));

const stats = (days: number, { nowMs = NOW_MS, timeZone = LONDON } = {}) =>
  Effect.runPromise(getActiveTimeByActivity(testDb, { nowMs, timeZone, days }));

const seconds = (
  values: Partial<Record<Activity, number>> = {}
): Record<Activity, number> => ({
  filming: 0,
  diagramming: 0,
  editing: 0,
  "video-review": 0,
  "animatic-review": 0,
  planning: 0,
  other: 0,
  ...values,
});

const recordingSession = async (session: {
  startedAtMs: number;
  stoppedAtMs?: number;
  status: "recording" | "stopped" | "crashed";
  clipEnds?: ReadonlyArray<number>;
  videoId?: string;
}) => {
  const id = crypto.randomUUID();
  await testDb.insert(schema.recordingSessions).values({
    id,
    videoId: session.videoId,
    cameraFilePath: "/c",
    screenFilePath: "/s",
    micFilePath: "/m",
    status: session.status,
    startedAt: sql`to_timestamp(${session.startedAtMs}::double precision / 1000)`,
    stoppedAt:
      session.stoppedAtMs === undefined
        ? null
        : sql`to_timestamp(${session.stoppedAtMs}::double precision / 1000)`,
  });
  const ends = session.clipEnds ?? [];
  if (ends.length === 0) return;
  const [video] = await testDb
    .insert(schema.videos)
    .values({ title: "V", originalFootagePath: "/f" })
    .returning();
  for (const [i, end] of ends.entries()) {
    await testDb.execute(sql`
      INSERT INTO ${schema.clips}
        (id, video_id, video_filename, source_start_time, source_end_time, "order", text, recording_session_id)
      VALUES (${crypto.randomUUID()}, ${video?.id ?? ""}, '/m', ${end - 5}, ${end}, ${`a${i}`}, '', ${id})
    `);
  }
};

describe("recording Active Time", () => {
  it("dates a span by the server's clock from its ago-offsets", async () => {
    await record(NOW_MS, [
      {
        activity: "planning",
        startedAgoMs: 30 * MINUTE,
        endedAgoMs: 10 * MINUTE,
      },
    ]);

    expect((await stats(1)).current.seconds).toEqual(
      seconds({ planning: 20 * 60 })
    );
  });

  it("upserts a re-sent span by its id, only ever extending its end", async () => {
    const id = crypto.randomUUID();
    const send = (nowMs: number, startedAgoMs: number, endedAgoMs: number) =>
      record(nowMs, [{ id, activity: "planning", startedAgoMs, endedAgoMs }]);

    await send(NOW_MS - 20 * MINUTE, 10 * MINUTE, 0);
    await send(NOW_MS - 10 * MINUTE, 20 * MINUTE, 0);
    await send(NOW_MS - 10 * MINUTE, 20 * MINUTE, 0);
    await send(NOW_MS - 5 * MINUTE, 25 * MINUTE, 15 * MINUTE);

    expect((await stats(1)).current.seconds).toEqual(
      seconds({ planning: 20 * 60 })
    );
  });
});

describe("tying Active Time to a Course", () => {
  it("keeps the Course a page names, takes a Video's Course from the Video, and keeps no id the database doesn't hold", async () => {
    const course = await seedCourse("Course A");
    const [standalone] = await testDb
      .insert(schema.videos)
      .values({ title: "S", originalFootagePath: "/f" })
      .returning();

    const at = (minutes: number) => NOW_MS - minutes * MINUTE;
    await span("planning", at(50), at(45), { courseId: course.courseId });
    await span("editing", at(40), at(35), { videoId: course.videoId });
    await span("editing", at(30), at(25), { videoId: standalone?.id ?? "" });
    await span("planning", at(20), at(15), { courseId: "gone" });
    await span("other", at(10), at(5), { videoId: "gone" });
    await span("diagramming", at(4), at(3));

    expect(await storedSubjects()).toEqual(
      expect.arrayContaining([
        { courseId: course.courseId, videoId: null },
        { courseId: course.courseId, videoId: course.videoId },
        { courseId: null, videoId: standalone?.id },
        { courseId: null, videoId: null },
      ])
    );
    expect(
      (await storedSubjects()).filter(
        (s) => s.courseId === null && s.videoId === null
      )
    ).toHaveLength(3);
  });

  it("splits each window by Course, with the Course's role, and what no Course claims separately", async () => {
    const a = await seedCourse("Course A", "revenue");
    const b = await seedCourse("Course B");
    const at = (minutes: number) => london(2026, 12, 10, 10, minutes, 0);
    await span("planning", at(0), at(20), { courseId: a.courseId });
    await span("editing", at(20), at(30), { videoId: b.videoId });
    await span("other", at(30), at(40));
    await recordingSession({
      startedAtMs: at(40),
      stoppedAtMs: at(55),
      status: "stopped",
      videoId: a.videoId,
    });
    await span("diagramming", at(45), at(60));

    const result = await stats(1);

    expect(result.current.courses).toEqual([
      {
        courseId: a.courseId,
        name: "Course A",
        role: "revenue",
        seconds: seconds({ planning: 20 * 60, filming: 15 * 60 }),
      },
      {
        courseId: b.courseId,
        name: "Course B",
        role: null,
        seconds: seconds({ editing: 10 * 60 }),
      },
    ]);
    expect(result.current.unattributed).toEqual(
      seconds({ other: 10 * 60, diagramming: 5 * 60 })
    );
    expect(result.current.seconds).toEqual(
      seconds({
        planning: 20 * 60,
        editing: 10 * 60,
        other: 10 * 60,
        filming: 15 * 60,
        diagramming: 5 * 60,
      })
    );
    expect(result.previous.courses).toEqual([]);
  });

  it("gives an instant two stretches of the same Activity share to the one with a Course", async () => {
    const a = await seedCourse("Course A");
    const at = (minutes: number) => london(2026, 12, 10, 10, minutes, 0);
    await span("planning", at(0), at(10));
    await span("planning", at(5), at(10), { courseId: a.courseId });

    const result = await stats(1);

    expect(result.current.courses[0]?.seconds).toEqual(
      seconds({ planning: 5 * 60 })
    );
    expect(result.current.unattributed).toEqual(seconds({ planning: 5 * 60 }));
  });
});

describe("Active Time by route", () => {
  it("stores the route a span names", async () => {
    await span("planning", NOW_MS - MINUTE, NOW_MS, {
      route: "/courses/:courseId",
    });

    const rows = await testDb.select().from(schema.activeTimeSpans);
    expect(rows.map((row) => row.route)).toEqual(["/courses/:courseId"]);
  });

  it("splits each window by route, most first, with a Recording Session and spans from before routes under none", async () => {
    const a = await seedCourse("Course A");
    const at = (minutes: number) => london(2026, 12, 10, 10, minutes, 0);
    await span("planning", at(0), at(20), {
      courseId: a.courseId,
      route: "/courses/:courseId",
    });
    await span("planning", at(20), at(25), {
      courseId: a.courseId,
      route: "/courses/:courseId/planning",
    });
    await span("other", at(25), at(35), { route: "/" });
    await span("other", at(35), at(38));
    await recordingSession({
      startedAtMs: at(40),
      stoppedAtMs: at(50),
      status: "stopped",
      videoId: a.videoId,
    });
    await span("video-review", at(40), at(50), {
      route: "/videos/:videoId/edit",
    });

    const result = await stats(1);

    expect(result.current.routes).toEqual([
      { route: "/courses/:courseId", seconds: seconds({ planning: 20 * 60 }) },
      { route: null, seconds: seconds({ other: 3 * 60, filming: 10 * 60 }) },
      { route: "/", seconds: seconds({ other: 10 * 60 }) },
      {
        route: "/courses/:courseId/planning",
        seconds: seconds({ planning: 5 * 60 }),
      },
    ]);
    expect(result.previous.routes).toEqual([]);
  });
});

const seedUser = async (handle: string) => {
  const name = `${handle}-${crypto.randomUUID().slice(0, 8)}`;
  const [user] = await testDb
    .insert(schema.users)
    .values({ name, displayName: name, kind: "person" })
    .returning();
  if (!user) throw new Error("no user");
  return { id: user.id, name };
};

const mainOf = async (courseId: string) => {
  const [main] = await testDb
    .execute<{ id: string }>(
      sql`
    SELECT id FROM ${schema.branches}
    WHERE course_id = ${courseId} AND name = 'main' AND state = 'open'
  `
    )
    .then((result) => result.rows);
  if (!main) throw new Error("no main");
  return main.id;
};

const fixtureBranchOf = async (courseId: string) => {
  const [branch] = await testDb
    .select({ id: schema.branches.id })
    .from(schema.branches)
    .where(
      and(
        eq(schema.branches.courseId, courseId),
        eq(schema.branches.name, FIXTURE_BRANCH)
      )
    );
  if (!branch) throw new Error("no fixture Branch");
  return branch.id;
};

const seedBranch = async (courseId: string, name: string, ownerId: string) => {
  const [branch] = await testDb
    .insert(schema.branches)
    .values({ courseId, name, ownerId })
    .returning();
  const [draft] = await testDb
    .insert(schema.commits)
    .values({ repoId: courseId, name: "Draft", branchId: branch?.id })
    .returning();
  const [section] = await testDb
    .insert(schema.sections)
    .values({ commitId: draft?.id ?? "", order: 1 })
    .returning();
  const [lesson] = await testDb
    .insert(schema.lessons)
    .values({ sectionId: section?.id ?? "", order: 1 })
    .returning();
  const [video] = await testDb
    .insert(schema.videos)
    .values({ lessonId: lesson?.id, title: "V", originalFootagePath: "/f" })
    .returning();
  return { branchId: branch?.id ?? "", videoId: video?.id ?? "" };
};

const storedBranchesAndUsers = async () =>
  (await testDb.select().from(schema.activeTimeSpans)).map((row) => ({
    route: row.route,
    branchId: row.branchId,
    userId: row.userId,
  }));

describe("Active Time by Branch and by User", () => {
  it("stores the Branch a page was on and the User who spent it: a Branch's Video its Branch, a Course's page `main`, and none where no Course is", async () => {
    const course = await seedCourse("Course A");
    const someone = await seedUser("someone");
    const branch = await seedBranch(course.courseId, "rework", someone.id);
    const main = await mainOf(course.courseId);
    const fixtureBranch = await fixtureBranchOf(course.courseId);
    const at = (minutes: number) => NOW_MS - minutes * MINUTE;

    await span(
      "video-review",
      at(50),
      at(45),
      { videoId: branch.videoId, route: "/videos/:videoId/edit" },
      someone.id
    );
    await span(
      "planning",
      at(40),
      at(35),
      { courseId: course.courseId, route: "/courses/:courseId" },
      someone.id
    );
    await span(
      "video-review",
      at(30),
      at(25),
      { videoId: course.videoId, route: "/videos/:id/edit" },
      someone.id
    );
    await span("other", at(20), at(15), { route: "/" }, someone.id);
    await span("other", at(10), at(5), { route: "/gone" }, "no-such-user");

    expect(await storedBranchesAndUsers()).toEqual(
      expect.arrayContaining([
        {
          route: "/videos/:videoId/edit",
          branchId: branch.branchId,
          userId: someone.id,
        },
        { route: "/courses/:courseId", branchId: main, userId: someone.id },
        {
          route: "/videos/:id/edit",
          branchId: fixtureBranch,
          userId: someone.id,
        },
        { route: "/", branchId: null, userId: someone.id },
        { route: "/gone", branchId: null, userId: null },
      ])
    );
  });

  it("splits each window by Branch and by User, most first, with older spans under none, and a Recording Session on its Video's Branch", async () => {
    const course = await seedCourse("Course A");
    const someone = await seedUser("someone");
    const other = await seedUser("other");
    const branch = await seedBranch(course.courseId, "rework", someone.id);
    const main = await mainOf(course.courseId);
    const at = (minutes: number) => london(2026, 12, 10, 10, minutes, 0);

    await span(
      "planning",
      at(0),
      at(20),
      { courseId: course.courseId },
      other.id
    );
    await span(
      "video-review",
      at(20),
      at(25),
      { videoId: branch.videoId },
      someone.id
    );
    await span("other", at(25), at(28));
    await recordingSession({
      startedAtMs: at(30),
      stoppedAtMs: at(40),
      status: "stopped",
      videoId: branch.videoId,
    });

    const result = await stats(1);

    expect(result.current.branches).toEqual([
      {
        branchId: main,
        name: "main",
        courseId: course.courseId,
        courseName: "Course A",
        seconds: seconds({ planning: 20 * 60 }),
      },
      {
        branchId: branch.branchId,
        name: "rework",
        courseId: course.courseId,
        courseName: "Course A",
        seconds: seconds({ "video-review": 5 * 60, filming: 10 * 60 }),
      },
      {
        branchId: null,
        name: null,
        courseId: null,
        courseName: null,
        seconds: seconds({ other: 3 * 60 }),
      },
    ]);
    expect(result.current.users).toEqual([
      {
        userId: other.id,
        name: other.name,
        seconds: seconds({ planning: 20 * 60 }),
      },
      {
        userId: null,
        name: null,
        seconds: seconds({ other: 3 * 60, filming: 10 * 60 }),
      },
      {
        userId: someone.id,
        name: someone.name,
        seconds: seconds({ "video-review": 5 * 60 }),
      },
    ]);
    expect(result.previous.branches).toEqual([]);
    expect(result.previous.users).toEqual([]);
  });

  it("gives an instant two stretches of the same Activity share to the one with a Branch and a User, so filming on the Video Editor names who filmed", async () => {
    const course = await seedCourse("Course A");
    const someone = await seedUser("someone");
    const branch = await seedBranch(course.courseId, "rework", someone.id);
    const at = (minutes: number) => london(2026, 12, 10, 10, minutes, 0);
    await recordingSession({
      startedAtMs: at(0),
      stoppedAtMs: at(10),
      status: "stopped",
      videoId: branch.videoId,
    });
    await span(
      "filming",
      at(0),
      at(10),
      { videoId: branch.videoId },
      someone.id
    );

    const result = await stats(1);

    expect(result.current.users).toEqual([
      {
        userId: someone.id,
        name: someone.name,
        seconds: seconds({ filming: 10 * 60 }),
      },
    ]);
    expect(result.current.branches.map((b) => b.name)).toEqual(["rework"]);
  });
});

describe("Active Time by Activity", () => {
  it("counts each instant of overlapping stretches once, for the Activity with the highest precedence", async () => {
    const at = (minutes: number) => london(2026, 12, 10, 10, minutes, 0);
    await span("other", at(0), at(60));
    await span("planning", at(10), at(40));
    await span("animatic-review", at(20), at(30));
    await span("video-review", at(17), at(22));
    await span("editing", at(25), at(35));
    await span("diagramming", at(33), at(38));
    await recordingSession({
      startedAtMs: at(28),
      stoppedAtMs: at(34),
      status: "stopped",
    });

    expect((await stats(1)).current.seconds).toEqual(
      seconds({
        filming: 6 * 60,
        diagramming: 4 * 60,
        editing: 3 * 60,
        "video-review": 5 * 60,
        "animatic-review": 3 * 60,
        planning: 9 * 60,
        other: 30 * 60,
      })
    );
  });

  it("counts a Recording Session as filming, to its stop, its last Clip's end, or now while it records", async () => {
    const at = (hour: number, minute = 0) =>
      london(2026, 12, 10, hour, minute, 0);
    await recordingSession({
      startedAtMs: at(8),
      stoppedAtMs: at(8, 30),
      status: "stopped",
      clipEnds: [60],
    });
    await recordingSession({
      startedAtMs: at(9),
      status: "crashed",
      clipEnds: [300, 600, 120],
    });
    await recordingSession({ startedAtMs: at(10), status: "stopped" });
    await recordingSession({ startedAtMs: at(11, 45), status: "recording" });

    expect((await stats(1)).current.seconds).toEqual(
      seconds({ filming: 30 * 60 + 10 * 60 + 15 * 60 })
    );
  });

  it("never counts a Recording Session left recording for more than 12 hours", async () => {
    await recordingSession({
      startedAtMs: NOW_MS - 3 * 24 * 60 * MINUTE,
      status: "recording",
    });

    expect((await stats(7)).current.seconds).toEqual(
      seconds({ filming: 12 * 60 * 60 })
    );
  });

  it("splits a stretch across local midnight between the two windows", async () => {
    await span(
      "planning",
      london(2026, 12, 9, 23, 50, 0),
      london(2026, 12, 10, 0, 15, 0)
    );

    const result = await stats(1);

    expect(result).toMatchObject({
      days: 1,
      timeZone: LONDON,
      current: { from: "2026-12-10", to: "2026-12-10" },
      previous: { from: "2026-12-09", to: "2026-12-09" },
    });
    expect(result.current.seconds).toEqual(seconds({ planning: 15 * 60 }));
    expect(result.previous.seconds).toEqual(seconds({ planning: 10 * 60 }));
  });

  it("counts a day the clocks change as the day it was in UK time", async () => {
    const nowMs = london(2026, 3, 29, 23, 30, 0);
    await span("other", london(2026, 3, 28, 23, 30, 0), nowMs);

    const result = await stats(1, { nowMs });

    expect(result.current).toMatchObject({
      from: "2026-03-29",
      to: "2026-03-29",
      seconds: seconds({ other: 22.5 * 60 * 60 }),
    });
    expect(result.previous.seconds).toEqual(seconds({ other: 30 * 60 }));
  });

  it("starts each day at midnight in the time zone it is asked for", async () => {
    const nowMs = zonedToEpochMs([2026, 12, 10, 12, 0, 0], "UTC");
    await span(
      "planning",
      zonedToEpochMs([2026, 12, 10, 3, 0, 0], "UTC"),
      zonedToEpochMs([2026, 12, 10, 7, 0, 0], "UTC")
    );

    const result = await stats(1, { nowMs, timeZone: "America/New_York" });

    expect(result.timeZone).toBe("America/New_York");
    expect(result.current.seconds).toEqual(seconds({ planning: 2 * 60 * 60 }));
    expect(result.previous.seconds).toEqual(seconds({ planning: 2 * 60 * 60 }));
  });

  it("puts today and the n-1 days before in the current window, the n before that in the previous, and nothing older", async () => {
    const day = (d: number) => london(2026, 12, d, 9, 0, 0);
    await span("planning", day(10), day(10) + 10 * MINUTE);
    await span("planning", day(4), day(4) + 20 * MINUTE);
    await span("planning", day(3), day(3) + 40 * MINUTE);
    await span("other", day(1) - 24 * 60 * MINUTE * 25, day(1));

    const result = await stats(7);

    expect(result.current).toMatchObject({
      from: "2026-12-04",
      to: "2026-12-10",
      seconds: seconds({ planning: 30 * 60 }),
    });
    expect(result.previous.from).toBe("2026-11-27");
    expect(result.previous.to).toBe("2026-12-03");
    expect(result.previous.seconds.planning).toBe(40 * 60);
    expect(result.previous.seconds.other).toBe(
      (day(1) - london(2026, 11, 27, 0, 0, 0)) / 1000
    );
  });
});
