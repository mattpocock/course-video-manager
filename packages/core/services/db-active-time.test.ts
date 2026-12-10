import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { Effect } from "effect";
import * as schema from "../db/schema.js";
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
    startedAgoMs: number;
    endedAgoMs: number;
  }>
) =>
  Effect.runPromise(
    recordActiveTimeSpans(testDb, {
      nowMs,
      spans: spans.map((span) => ({ id: crypto.randomUUID(), ...span })),
    })
  );

const span = (activity: Activity, fromMs: number, toMs: number) =>
  record(toMs, [{ activity, startedAgoMs: toMs - fromMs, endedAgoMs: 0 }]);

const stats = (days: number, { nowMs = NOW_MS, timeZone = LONDON } = {}) =>
  Effect.runPromise(getActiveTimeByActivity(testDb, { nowMs, timeZone, days }));

const seconds = (
  values: Partial<Record<Activity, number>> = {}
): Record<Activity, number> => ({
  filming: 0,
  editing: 0,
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
}) => {
  const id = crypto.randomUUID();
  await testDb.insert(schema.recordingSessions).values({
    id,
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

describe("Active Time by Activity", () => {
  it("counts each instant of overlapping stretches once, for the Activity with the highest precedence", async () => {
    const at = (minutes: number) => london(2026, 12, 10, 10, minutes, 0);
    await span("other", at(0), at(60));
    await span("planning", at(10), at(40));
    await span("animatic-review", at(20), at(30));
    await span("editing", at(25), at(35));
    await recordingSession({
      startedAtMs: at(28),
      stoppedAtMs: at(32),
      status: "stopped",
    });

    expect((await stats(1)).current.seconds).toEqual(
      seconds({
        filming: 4 * 60,
        editing: 6 * 60,
        "animatic-review": 5 * 60,
        planning: 15 * 60,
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

    expect(result.current).toEqual({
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

    expect(result.current).toEqual({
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
