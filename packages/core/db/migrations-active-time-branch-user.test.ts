import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0083_active_time_branch_user";
const SPANS = `"course-video-manager_active_time_span"`;

const RESTORE_SQL_IN_PR_BODY = `
ALTER TABLE "course-video-manager_active_time_span" DROP CONSTRAINT IF EXISTS "active_time_span_branch_fk";
ALTER TABLE "course-video-manager_active_time_span" DROP CONSTRAINT IF EXISTS "active_time_span_user_fk";
ALTER TABLE "course-video-manager_active_time_span" DROP COLUMN IF EXISTS "branch_id";
ALTER TABLE "course-video-manager_active_time_span" DROP COLUMN IF EXISTS "user_id";
`;

const EVERY_SPAN = `
  SELECT md5(string_agg(
    concat_ws('|', id, activity, course_id, video_id, route, started_at, ended_at, created_at),
    ',' ORDER BY id
  )) AS checksum, count(*)::int AS spans
  FROM ${SPANS}
`;

describe(`${TAG} lets a span name its Branch and its User`, () => {
  it(
    "leaves every older span unchanged with no Branch or User, takes a span with both, clears them rather than deleting the span, is a no-op the second time, and is undone by the restore SQL in its PR",
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      const insertSpan = (columns: string, values: string) =>
        exec(`
          INSERT INTO ${SPANS} (id, activity, course_id, route, started_at, ended_at${columns})
          VALUES (gen_random_uuid(), 'planning', 'course-1', '/courses/:courseId',
                  '2026-12-10T10:00Z', '2026-12-10T10:01Z'${values})
        `);
      try {
        await exec(`
          INSERT INTO "course-video-manager_course" (id, name) VALUES ('course-1', 'Course');
          INSERT INTO "course-video-manager_user" (id, name, display_name, kind, is_admin)
          VALUES ('user-1', 'someone', 'Someone', 'person', false);
        `);
        await insertSpan("", "");
        await insertSpan("", "");
        const before = await rows(EVERY_SPAN);

        await migrateThrough(db, TAG);

        expect(await rows(EVERY_SPAN)).toEqual(before);
        expect(await rows(`SELECT branch_id, user_id FROM ${SPANS}`)).toEqual([
          { branch_id: null, user_id: null },
          { branch_id: null, user_id: null },
        ]);
        const [main] = await rows(`
          SELECT id FROM "course-video-manager_branch"
          WHERE course_id = 'course-1' AND name = 'main'
        `);
        await insertSpan(", branch_id, user_id", `, '${main?.id}', 'user-1'`);
        await expect(
          insertSpan(", branch_id", ", 'no-such-branch'")
        ).rejects.toThrow();
        await expect(
          insertSpan(", user_id", ", 'no-such-user'")
        ).rejects.toThrow();

        await migrateThrough(db, TAG);
        expect(
          await rows(
            `SELECT count(*)::int AS spans, count(branch_id)::int AS on_a_branch, count(user_id)::int AS by_a_user FROM ${SPANS}`
          )
        ).toEqual([{ spans: 3, on_a_branch: 1, by_a_user: 1 }]);

        await exec(
          `DELETE FROM "course-video-manager_course" WHERE id = 'course-1'`
        );
        expect(
          await rows(
            `SELECT count(*)::int AS spans, count(branch_id)::int AS on_a_branch FROM ${SPANS}`
          )
        ).toEqual([{ spans: 3, on_a_branch: 0 }]);

        const afterMigration = await rows(EVERY_SPAN);
        await exec(RESTORE_SQL_IN_PR_BODY);

        expect(await rows(EVERY_SPAN)).toEqual(afterMigration);
        expect(
          await rows(`
            SELECT column_name FROM information_schema.columns
            WHERE table_name = 'course-video-manager_active_time_span'
              AND column_name IN ('branch_id', 'user_id')
          `)
        ).toEqual([]);
        await expect(insertSpan(", branch_id", ", NULL")).rejects.toThrow();
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
