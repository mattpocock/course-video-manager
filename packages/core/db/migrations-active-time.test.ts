import { sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  MIGRATIONS_FOLDER,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0066_active_time";
const SPAN = "11111111-2222-4333-8444-555555555555";

describe("Active Time", () => {
  it(
    `${TAG} adds the Active Time table and a Recording Session's stop, leaves every Recording Session unstopped, and refuses a bad span`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      try {
        await db.execute(sql`
          INSERT INTO "course-video-manager_recording_session"
            (id, camera_file_path, screen_file_path, mic_file_path, status)
          VALUES ('r', '/c', '/s', '/m', 'stopped')
        `);

        await migrateThrough(db, TAG);

        const rows = async (query: string) =>
          (await db.execute(sql.raw(query))).rows;
        expect(
          await rows(
            `SELECT id, stopped_at FROM "course-video-manager_recording_session"`
          )
        ).toEqual([{ id: "r", stopped_at: null }]);

        const insertSpan = (activity: string, start: string, end: string) =>
          db.execute(sql`
            INSERT INTO "course-video-manager_active_time_span"
              (id, activity, started_at, ended_at)
            VALUES (gen_random_uuid(), ${activity}, ${start}::timestamptz, ${end}::timestamptz)
          `);
        for (const activity of [
          "filming",
          "editing",
          "animatic-review",
          "planning",
          "other",
        ]) {
          await insertSpan(activity, "2026-12-10T10:00Z", "2026-12-10T10:01Z");
        }
        await expect(
          insertSpan("idle", "2026-12-10T10:00Z", "2026-12-10T10:01Z")
        ).rejects.toThrow();
        await expect(
          insertSpan("planning", "2026-12-10T10:01Z", "2026-12-10T10:00Z")
        ).rejects.toThrow();
        await db.execute(sql`
          INSERT INTO "course-video-manager_active_time_span"
            (id, activity, started_at, ended_at)
          VALUES (${SPAN}, 'planning', '2026-12-10T11:00Z', '2026-12-10T11:05Z')
        `);

        const rerunStatements = readFileSync(
          join(MIGRATIONS_FOLDER, `${TAG}.sql`),
          "utf-8"
        ).split("--> statement-breakpoint");
        for (const statement of rerunStatements) {
          await db.execute(sql.raw(statement));
        }
        expect(
          await rows(
            `SELECT count(*)::int AS spans FROM "course-video-manager_active_time_span"`
          )
        ).toEqual([{ spans: 6 }]);
        expect(
          await rows(
            `SELECT id, stopped_at FROM "course-video-manager_recording_session"`
          )
        ).toEqual([{ id: "r", stopped_at: null }]);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
