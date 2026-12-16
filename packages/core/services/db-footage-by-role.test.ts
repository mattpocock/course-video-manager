import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import * as schema from "../db/schema.js";
import type { CourseRole } from "../features/courses/course-role.js";
import { zonedToEpochMs } from "../features/time/london-time.js";
import { createClipOperations } from "./db-clip-operations.server.js";
import { getFootageByRole } from "./db-footage-by-role.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import { ActingUser } from "./acting-user.js";

const runAsTestUser = <A, E>(effect: Effect.Effect<A, E, ActingUser>) =>
  Effect.runPromise(Effect.provide(effect, ActingUser.test));

let testDb: TestDb;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const LONDON = "Europe/London";
const NOW_MS = zonedToEpochMs([2026, 10, 12, 9, 0, 0], "UTC");

const byRole = (days: number, timeZone = LONDON) =>
  Effect.runPromise(
    getFootageByRole(testDb, { nowMs: NOW_MS, timeZone, days })
  );

const only = <T>(rows: ReadonlyArray<T>): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected one row");
  return row;
};

const lessonVideo = async (role: CourseRole | null) => {
  const course = only(
    await testDb
      .insert(schema.courses)
      .values({ name: crypto.randomUUID(), role })
      .returning()
  );
  const commit = only(
    await testDb
      .insert(schema.commits)
      .values({ repoId: course.id, name: "", commitState: "draft" })
      .returning()
  );
  const section = only(
    await testDb
      .insert(schema.sections)
      .values({ commitId: commit.id, title: "S", order: 1 })
      .returning()
  );
  const lesson = only(
    await testDb
      .insert(schema.lessons)
      .values({ sectionId: section.id, title: "L", order: 1 })
      .returning()
  );
  const video = only(
    await testDb
      .insert(schema.videos)
      .values({ lessonId: lesson.id, title: "V", originalFootagePath: "/f" })
      .returning()
  );
  return { videoId: video.id, commitId: commit.id };
};

const publish = (commitId: string) =>
  testDb
    .update(schema.commits)
    .set({ commitState: "published" })
    .where(eq(schema.commits.id, commitId));

const standaloneVideo = async (opts: { pitch?: boolean } = {}) => {
  const pitchId = opts.pitch
    ? only(await testDb.insert(schema.pitches).values({}).returning()).id
    : null;
  const video = only(
    await testDb
      .insert(schema.videos)
      .values({ title: "V", originalFootagePath: "/f", pitchId })
      .returning()
  );
  return video.id;
};

const film = async (
  videoId: string,
  file: string,
  filmedAt: string,
  seconds: number,
  extra: {
    readonly archived?: boolean;
    readonly scene?: string;
    readonly origin?: "cli";
  } = {}
) => {
  const clips = await runAsTestUser(
    createClipOperations(testDb).appendClips({
      videoId,
      insertionPoint: { type: "start" },
      clips: [{ inputVideo: file, startTime: 0, endTime: seconds }],
    })
  );
  await testDb
    .update(schema.clips)
    .set({
      createdAt: sql`${filmedAt}::timestamptz`,
      archived: extra.archived ?? false,
      scene: extra.scene ?? null,
      origin: extra.origin ?? "video-editor",
    })
    .where(eq(schema.clips.id, only(clips).id));
};

const zero = { revenue: 0, audience: 0, internal: 0, unclassified: 0 };

describe("getFootageByRole", () => {
  it("is zero in both windows with no Footage, and names each window's days", async () => {
    expect(await byRole(30)).toEqual({
      days: 30,
      timeZone: LONDON,
      current: { from: "2026-09-13", to: "2026-10-12", seconds: zero },
      previous: { from: "2026-08-14", to: "2026-09-12", seconds: zero },
    });
  });

  it("splits by the Course Role of a Lesson's Course, unclassified when it has none", async () => {
    const at = "2026-10-12T08:00:00Z";
    await film((await lessonVideo("revenue")).videoId, "r.mp4", at, 60);
    await film((await lessonVideo("audience")).videoId, "a.mp4", at, 30);
    await film((await lessonVideo("internal")).videoId, "i.mp4", at, 20);
    await film((await lessonVideo(null)).videoId, "u.mp4", at, 10);

    expect((await byRole(7)).current.seconds).toEqual({
      revenue: 60,
      audience: 30,
      internal: 20,
      unclassified: 10,
    });
  });

  it("counts a standalone Video as audience and a Pitch's Video as internal", async () => {
    const at = "2026-10-12T08:00:00Z";
    await film(await standaloneVideo(), "s.mp4", at, 45);
    await film(await standaloneVideo({ pitch: true }), "p.mp4", at, 15);

    expect((await byRole(7)).current.seconds).toEqual({
      ...zero,
      audience: 45,
      internal: 15,
    });
  });

  it("starts each window at local midnight, 23:00 UTC the day before in BST", async () => {
    const video = await standaloneVideo();
    await film(video, "current-first.mp4", "2026-10-10T23:00:00Z", 1);
    await film(video, "previous-last.mp4", "2026-10-10T22:59:59Z", 2);
    await film(video, "previous-first.mp4", "2026-10-08T23:00:00Z", 4);
    await film(video, "too-old.mp4", "2026-10-08T22:59:59Z", 8);

    expect(await byRole(2)).toEqual({
      days: 2,
      timeZone: LONDON,
      current: {
        from: "2026-10-11",
        to: "2026-10-12",
        seconds: { ...zero, audience: 1 },
      },
      previous: {
        from: "2026-10-09",
        to: "2026-10-10",
        seconds: { ...zero, audience: 2 + 4 },
      },
    });
  });

  it("puts the day start in the given time zone", async () => {
    await film(await standaloneVideo(), "t.mp4", "2026-10-11T23:30:00Z", 90);

    expect((await byRole(1, LONDON)).current.seconds.audience).toBe(90);
    expect((await byRole(1, "UTC")).current.seconds.audience).toBe(0);
    expect((await byRole(1, "UTC")).previous.seconds.audience).toBe(90);
  });

  it("counts a stretch of Footage on two live Videos once, with its earliest copy's role", async () => {
    const paid = (await lessonVideo("revenue")).videoId;
    const free = (await lessonVideo("audience")).videoId;
    await film(free, "take.mp4", "2026-10-12T08:00:00Z", 100);
    await film(paid, "take.mp4", "2026-10-12T07:00:00Z", 100);

    expect((await byRole(7)).current.seconds).toEqual({
      ...zero,
      revenue: 100,
    });
  });

  it("leaves out a Commit's frozen copies, archived Clips, Effect Clips and CLI-made Clips", async () => {
    const at = "2026-10-12T08:00:00Z";
    const committed = await lessonVideo("revenue");
    await film(committed.videoId, "c.mp4", at, 100);
    await publish(committed.commitId);
    const { videoId } = await lessonVideo("revenue");
    await film(videoId, "kept.mp4", at, 5);
    await film(videoId, "cut.mp4", at, 10, { archived: true });
    await film(videoId, "fx.mp4", at, 20, { scene: "white noise" });
    await film(videoId, "cli.mp4", at, 40, { origin: "cli" });

    expect((await byRole(7)).current.seconds).toEqual({ ...zero, revenue: 5 });
  });
});
