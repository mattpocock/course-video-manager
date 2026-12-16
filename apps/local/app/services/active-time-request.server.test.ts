import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Effect, TestClock, TestContext } from "effect";
import { activeTimeSpans } from "@/db/schema";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { recordActiveTimeRequest } from "./active-time-request.server";

let testDb: TestDb;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const NOW_MS = 1_796_900_000_000;
const ID = "aaaaaaaa-bbbb-4ccc-8ddd-000000000001";

const post = (payload: unknown) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      return yield* recordActiveTimeRequest(testDb, payload);
    }).pipe(Effect.provide(TestContext.TestContext), Effect.either)
  );

const stored = async () =>
  (await testDb.select().from(activeTimeSpans)).map((row) => ({
    id: row.id,
    activity: row.activity,
    courseId: row.courseId,
    videoId: row.videoId,
    startedAt: row.startedAt.getTime(),
    endedAt: row.endedAt.getTime(),
  }));

describe("POST /api/active-time", () => {
  it("stores each span on the server's clock, with its Activity, and no Course or Video the database doesn't hold", async () => {
    const result = await post({
      spans: [
        {
          id: ID,
          activity: "planning",
          courseId: "no-such-course",
          videoId: "no-such-video",
          startedAgoMs: 60_000,
          endedAgoMs: 15_000,
        },
      ],
    });

    expect(result._tag).toBe("Right");
    expect(await stored()).toEqual([
      {
        id: ID,
        activity: "planning",
        courseId: null,
        videoId: null,
        startedAt: NOW_MS - 60_000,
        endedAt: NOW_MS - 15_000,
      },
    ]);
  });

  it("refuses a span that ends before it starts, an unknown Activity, a bad id, no Course or Video field, or a body with extra content", async () => {
    const span = {
      id: ID,
      activity: "planning",
      courseId: null,
      videoId: null,
      startedAgoMs: 60_000,
      endedAgoMs: 0,
    };
    for (const payload of [
      { spans: [{ ...span, startedAgoMs: 0, endedAgoMs: 1 }] },
      { spans: [{ ...span, activity: "idle" }] },
      { spans: [{ ...span, id: "not-a-uuid" }] },
      { spans: [{ ...span, endedAgoMs: -1 }] },
      { spans: [{ ...span, startedAgoMs: 8 * 24 * 60 * 60_000 }] },
      { spans: [{ ...span, pathname: "/courses/c1" }] },
      { spans: [{ ...span, courseId: undefined }] },
      { spans: [{ ...span, videoId: "v".repeat(256) }] },
    ]) {
      const result = await post(payload);
      expect(result._tag, JSON.stringify(payload)).toBe("Left");
    }
    expect(await stored()).toEqual([]);
  });

  it("stores the route a span names, and none for a span from a tab that predates routes", async () => {
    const span = {
      activity: "planning",
      courseId: null,
      videoId: null,
      startedAgoMs: 60_000,
      endedAgoMs: 0,
    };
    const result = await post({
      spans: [
        { ...span, id: ID, route: "/courses/:courseId" },
        { ...span, id: "aaaaaaaa-bbbb-4ccc-8ddd-000000000002" },
      ],
    });

    expect(result._tag).toBe("Right");
    const routes = (await testDb.select().from(activeTimeSpans))
      .map((row) => [row.id, row.route])
      .sort();
    expect(routes).toEqual([
      [ID, "/courses/:courseId"],
      ["aaaaaaaa-bbbb-4ccc-8ddd-000000000002", null],
    ]);
  });

  it("refuses a route that is not a path, or is too long", async () => {
    const span = {
      id: ID,
      activity: "planning",
      courseId: null,
      videoId: null,
      startedAgoMs: 60_000,
      endedAgoMs: 0,
    };
    for (const route of ["courses", `/${"x".repeat(255)}`]) {
      const result = await post({ spans: [{ ...span, route }] });
      expect(result._tag, route).toBe("Left");
    }
    expect(await stored()).toEqual([]);
  });
});
