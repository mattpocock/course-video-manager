import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Effect, Layer, TestClock, TestContext } from "effect";
import { sql } from "drizzle-orm";
import { ActingUser, type User } from "@cvm/core/services/acting-user";
import {
  activeTimeSpans,
  branches,
  commits,
  courses,
  lessons,
  sections,
  users,
  videos,
} from "@/db/schema";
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

const post = (payload: unknown, actingUser: User = ActingUser.testUser) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      return yield* recordActiveTimeRequest(testDb, payload);
    }).pipe(
      Effect.provide(
        Layer.merge(
          TestContext.TestContext,
          Layer.succeed(ActingUser, actingUser)
        )
      ),
      Effect.either
    )
  );

const seedCourseWithBranch = async (ownerId: string) => {
  const [course] = await testDb
    .insert(courses)
    .values({ name: "Course" })
    .returning();
  const courseId = course?.id ?? "";
  const [branch] = await testDb
    .insert(branches)
    .values({ courseId, name: "rework", ownerId })
    .returning();
  const [draft] = await testDb
    .insert(commits)
    .values({ repoId: courseId, name: "Draft", branchId: branch?.id })
    .returning();
  const [section] = await testDb
    .insert(sections)
    .values({ commitId: draft?.id ?? "", order: 1 })
    .returning();
  const [lesson] = await testDb
    .insert(lessons)
    .values({ sectionId: section?.id ?? "", order: 1 })
    .returning();
  const [video] = await testDb
    .insert(videos)
    .values({ lessonId: lesson?.id, title: "V", originalFootagePath: "/f" })
    .returning();
  const main = await testDb.execute<{ id: string }>(sql`
    SELECT id FROM ${branches} WHERE course_id = ${courseId} AND name = 'main'
  `);
  return {
    courseId,
    branchId: branch?.id ?? "",
    mainId: main.rows[0]?.id ?? "",
    videoId: video?.id ?? "",
  };
};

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

  it("stores the signed-in User and the page's Branch: a Branch's Video Editor its Branch, a Course's page `main`", async () => {
    const name = `someone-${crypto.randomUUID().slice(0, 8)}`;
    const [person] = await testDb
      .insert(users)
      .values({ name, displayName: name, kind: "person" })
      .returning();
    const signedIn = { ...ActingUser.testUser, id: person?.id ?? "", name };
    const course = await seedCourseWithBranch(signedIn.id);
    const span = {
      startedAgoMs: 60_000,
      endedAgoMs: 0,
      courseId: null,
      videoId: null,
    };

    const result = await post(
      {
        spans: [
          {
            ...span,
            id: ID,
            activity: "video-review",
            videoId: course.videoId,
            route: "/videos/:videoId/edit",
          },
          {
            ...span,
            id: "aaaaaaaa-bbbb-4ccc-8ddd-000000000002",
            activity: "planning",
            courseId: course.courseId,
            route: "/courses/:courseId",
          },
        ],
      },
      signedIn
    );

    expect(result._tag).toBe("Right");
    const rows = (await testDb.select().from(activeTimeSpans))
      .map((row) => ({
        id: row.id,
        branchId: row.branchId,
        userId: row.userId,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
    expect(rows).toEqual([
      { id: ID, branchId: course.branchId, userId: signedIn.id },
      {
        id: "aaaaaaaa-bbbb-4ccc-8ddd-000000000002",
        branchId: course.mainId,
        userId: signedIn.id,
      },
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
