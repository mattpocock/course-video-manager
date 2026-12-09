import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import * as schema from "@/db/schema";
import { clips } from "@/db/schema";
import { getFootageByRole } from "@cvm/core/services/db-footage-by-role.server";
import {
  setupClipServiceTests,
  clipService,
  testDb,
  start,
} from "./clip-service-test-setup";
import { toDate } from "@/packages/clock";

setupClipServiceTests();

const NOW = "2026-10-12T09:00:00Z";
const LONDON = "Europe/London";

const only = <T>(rows: ReadonlyArray<T>): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected one row");
  return row;
};

const film = async (
  videoId: string,
  file: string,
  createdAt: string,
  seconds: number,
  extra: { archived?: boolean; transcribedAt?: string } = {}
) => {
  const clip = only(
    await clipService.appendClips({
      videoId,
      insertionPoint: start,
      items: [],
      clips: [{ inputVideo: file, startTime: 0, endTime: seconds }],
    })
  );
  await testDb
    .update(clips)
    .set({
      createdAt: toDate(createdAt),
      transcribedAt: extra.transcribedAt ? toDate(extra.transcribedAt) : null,
      archived: extra.archived ?? false,
    })
    .where(eq(clips.id, clip.id));
};

describe("getFootageByRole against the sidebar's footage stats", () => {
  it("over 7 days, its roles add up to the sidebar's 7-day total", async () => {
    const course = only(
      await testDb
        .insert(schema.courses)
        .values({ name: "Course", role: "revenue" })
        .returning()
    );
    const draft = only(
      await testDb
        .insert(schema.commits)
        .values({ repoId: course.id, name: "", commitState: "draft" })
        .returning()
    );
    const section = only(
      await testDb
        .insert(schema.sections)
        .values({ commitId: draft.id, title: "S", order: 1 })
        .returning()
    );
    const lesson = only(
      await testDb
        .insert(schema.lessons)
        .values({ sectionId: section.id, title: "L", order: 1 })
        .returning()
    );
    const lessonVideo = only(
      await testDb
        .insert(schema.videos)
        .values({ lessonId: lesson.id, title: "V", originalFootagePath: "/f" })
        .returning()
    ).id;
    const standalone = (await clipService.createVideo("Standalone")).id;

    await film(lessonVideo, "a.mp4", "2026-10-12T08:00:00Z", 60, {
      transcribedAt: "2026-10-06T10:00:00Z",
    });
    await film(standalone, "a.mp4", "2026-10-12T08:00:00Z", 60);
    await film(standalone, "b.mp4", "2026-10-05T23:00:00Z", 7);
    await film(standalone, "c.mp4", "2026-10-05T22:59:59Z", 9);
    await film(lessonVideo, "e.mp4", "2026-10-11T08:00:00Z", 11, {
      archived: true,
    });

    const sidebar = await clipService.getFootageStats({
      now: toDate(NOW),
      timeZone: LONDON,
    });
    const { current } = await Effect.runPromise(
      getFootageByRole(testDb, {
        nowMs: toDate(NOW).getTime(),
        timeZone: LONDON,
        days: 7,
      })
    );

    expect(sidebar.last7DaysSeconds).toBe(67);
    expect(current.seconds).toEqual({
      revenue: 60,
      audience: 7,
      internal: 0,
      unclassified: 0,
    });
  });
});
