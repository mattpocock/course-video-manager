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

const TAG = "0082_job_started_by";
const JOB = `"course-video-manager_job"`;

const RESTORE_SQL_IN_PR_BODY = `
ALTER TABLE "course-video-manager_job" DROP COLUMN "started_by_backfilled";
ALTER TABLE "course-video-manager_job" DROP COLUMN "started_by_id";
`;

const SEED = `
  INSERT INTO ${JOB} (id, kind, title, lane, max_attempts, status, created_at) VALUES
    ('j1', 'export', 'One', 'encode', 3, 'succeeded', '2026-12-01T00:00:00Z'),
    ('j2', 'export', 'Two', 'encode', 3, 'failed', '2026-12-02T00:00:00Z'),
    ('j3', 'publish', 'Three', 'publish', 1, 'queued', '2026-12-03T00:00:00Z'),
    ('j4', 'publish', 'Four', 'publish', 1, 'running', '2026-12-04T00:00:00Z');
`;

describe("Jobs record the User who started them", () => {
  it(
    `${TAG} makes every existing Job Matt's and marks it backfilled, lets an older writer add a Job with no starter, runs twice as a no-op, and is undone by the restore SQL in its PR`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      try {
        await exec(SEED);
        const before = await rows(`SELECT * FROM ${JOB} ORDER BY id`);

        await migrateThrough(db, TAG);

        const startedBy = () =>
          rows(
            `SELECT id, started_by_id, started_by_backfilled FROM ${JOB} ORDER BY id`
          );
        const expected = ["j1", "j2", "j3", "j4"].map((id) => ({
          id,
          started_by_id: "user_matt",
          started_by_backfilled: true,
        }));
        expect(await startedBy()).toEqual(expected);

        await exec(
          `INSERT INTO ${JOB} (id, kind, title, lane, max_attempts) VALUES ('old', 'export', 'Old writer', 'encode', 3)`
        );
        expect(
          await rows(
            `SELECT started_by_id, started_by_backfilled FROM ${JOB} WHERE id = 'old'`
          )
        ).toEqual([{ started_by_id: null, started_by_backfilled: false }]);
        await exec(`DELETE FROM ${JOB} WHERE id = 'old'`);

        const statements = readFileSync(
          join(MIGRATIONS_FOLDER, `${TAG}.sql`),
          "utf-8"
        ).split("--> statement-breakpoint");
        for (const statement of statements) await exec(statement);
        expect(await startedBy()).toEqual(expected);

        await expect(
          exec(`UPDATE ${JOB} SET started_by_id = 'nobody' WHERE id = 'j1'`)
        ).rejects.toThrow();
        await expect(
          exec(
            `UPDATE ${JOB} SET started_by_id = NULL, started_by_backfilled = true WHERE id = 'j1'`
          )
        ).rejects.toThrow();

        await exec(RESTORE_SQL_IN_PR_BODY);
        expect(await rows(`SELECT * FROM ${JOB} ORDER BY id`)).toEqual(before);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
