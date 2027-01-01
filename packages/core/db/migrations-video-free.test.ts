import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0093_video_free";
const table = (name: string) => `"course-video-manager_${name}"`;

const MIGRATION_SQL = readFileSync(
  join(import.meta.dirname, `migrations/${TAG}.sql`),
  "utf-8"
);

const RESTORE_SQL_IN_PR_BODY = readFileSync(
  join(import.meta.dirname, `restore/${TAG}.restore.sql`),
  "utf-8"
);

const EVERY_VIDEO = `
  SELECT md5(string_agg(concat_ws('|', id, lesson_id, lineage_id, title, original_footage_path, body, archived, format, rev, created_at, updated_at), ',' ORDER BY id)) AS checksum,
         count(*)::int AS videos
  FROM ${table("video")}
`;

const freeColumn = `
  SELECT column_name FROM information_schema.columns
  WHERE table_name = 'course-video-manager_video' AND column_name = 'free'
`;

const freeById = `SELECT id, free FROM ${table("video")} ORDER BY id`;

describe(`${TAG} adds the Video's free flag`, () => {
  it(
    "keeps every Video, starts each one not free, refuses NULL, is a no-op run again, and is undone by the restore SQL in its PR",
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      try {
        await exec(`
          INSERT INTO ${table("video")} (id, lineage_id, title, original_footage_path, body, archived)
          VALUES ('video-1', 'lineage-1', 'One', '/synthetic/one', 'Body', false),
                 ('video-2', 'lineage-2', 'Two', '/synthetic/two', NULL, true);
        `);
        const videos = await rows(EVERY_VIDEO);

        await migrateThrough(db, TAG);

        expect(await rows(EVERY_VIDEO)).toEqual(videos);
        expect(await rows(freeById)).toEqual([
          { id: "video-1", free: false },
          { id: "video-2", free: false },
        ]);
        await exec(
          `INSERT INTO ${table("video")} (id, lineage_id, title, original_footage_path) VALUES ('video-3', 'lineage-3', 'Three', '/synthetic/three')`
        );
        await exec(
          `UPDATE ${table("video")} SET free = true WHERE id = 'video-2'`
        );
        await expect(
          exec(`UPDATE ${table("video")} SET free = NULL WHERE id = 'video-1'`)
        ).rejects.toThrow();

        await exec(MIGRATION_SQL);
        expect(await rows(freeById)).toEqual([
          { id: "video-1", free: false },
          { id: "video-2", free: true },
          { id: "video-3", free: false },
        ]);

        const videosAfter = await rows(EVERY_VIDEO);
        await exec(RESTORE_SQL_IN_PR_BODY);

        expect(await rows(EVERY_VIDEO)).toEqual(videosAfter);
        expect(await rows(freeColumn)).toEqual([]);
        expect(
          await rows(
            `SELECT count(*)::int AS n FROM "drizzle"."__drizzle_migrations" WHERE created_at = 1798805141594`
          )
        ).toEqual([{ n: 0 }]);

        await migrateThrough(db, TAG);
        expect(await rows(freeColumn)).toEqual([{ column_name: "free" }]);
        expect(await rows(freeById)).toEqual([
          { id: "video-1", free: false },
          { id: "video-2", free: false },
          { id: "video-3", free: false },
        ]);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
