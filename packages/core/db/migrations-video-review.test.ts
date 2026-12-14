import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0068_video_review_activity";
const SPANS = `"course-video-manager_active_time_span"`;

const RESTORE_SQL_IN_PR_BODY = `
UPDATE "course-video-manager_active_time_span" SET "activity" = 'animatic-review' WHERE "activity" = 'video-review';
ALTER TABLE "course-video-manager_active_time_span" DROP CONSTRAINT "active_time_span_activity_valid";
ALTER TABLE "course-video-manager_active_time_span" ADD CONSTRAINT "active_time_span_activity_valid" CHECK ("course-video-manager_active_time_span"."activity" IN ('filming', 'diagramming', 'editing', 'animatic-review', 'planning', 'other'));
`;

const OLDER_ACTIVITIES = [
  "filming",
  "diagramming",
  "editing",
  "animatic-review",
  "planning",
  "other",
];

describe(`${TAG} lets a span be video review`, () => {
  it(
    "keeps every older span and its label, takes video review and every older Activity, still refuses an unknown one, and is undone by the restore SQL in its PR",
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      const insertSpan = (activity: string) =>
        exec(`
          INSERT INTO ${SPANS} (id, activity, started_at, ended_at)
          VALUES (gen_random_uuid(), '${activity}', '2026-12-10T10:00Z', '2026-12-10T10:01Z')
        `);
      const labels = async () =>
        (
          await rows(
            `SELECT activity, count(*)::int AS spans FROM ${SPANS} GROUP BY activity ORDER BY activity`
          )
        ).map((row) => `${row.activity}:${row.spans}`);
      try {
        for (const activity of OLDER_ACTIVITIES) await insertSpan(activity);
        await expect(insertSpan("video-review")).rejects.toThrow();
        const before = await labels();

        await migrateThrough(db, TAG);

        expect(await labels()).toEqual(before);
        await insertSpan("video-review");
        for (const activity of OLDER_ACTIVITIES) await insertSpan(activity);
        await expect(insertSpan("idle")).rejects.toThrow();

        await exec(RESTORE_SQL_IN_PR_BODY);

        expect(await labels()).toEqual([
          "animatic-review:3",
          "diagramming:2",
          "editing:2",
          "filming:2",
          "other:2",
          "planning:2",
        ]);
        await expect(insertSpan("video-review")).rejects.toThrow();
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
