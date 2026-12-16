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

const TAG = "0074_commit_made_by";
const COMMIT = `"course-video-manager_commit"`;

const RESTORE_SQL_IN_PR_BODY = `
ALTER TABLE "course-video-manager_commit" DROP COLUMN "made_by_backfilled";
ALTER TABLE "course-video-manager_commit" DROP COLUMN "made_by_id";
`;

const SEED = `
  INSERT INTO "course-video-manager_course" (id, name) VALUES ('course', 'Course');
  INSERT INTO ${COMMIT} (id, course_id, name, state, created_at) VALUES
    ('draft', 'course', 'Draft', 'draft', '2026-12-01T00:00:00Z'),
    ('c1', 'course', 'One', 'published', '2026-12-02T00:00:00Z'),
    ('c2', 'course', 'Two', 'publish_failed', '2026-12-03T00:00:00Z'),
    ('c3', 'course', 'Three', 'committed', '2026-12-04T00:00:00Z');
`;

describe("Commits record the User who made them", () => {
  it(
    `${TAG} makes every existing Commit Matt's and marks it backfilled, leaves the Draft with no User, runs twice as a no-op, and is undone by the restore SQL in its PR`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      try {
        await exec(SEED);
        const before = await rows(`SELECT * FROM ${COMMIT} ORDER BY id`);

        await migrateThrough(db, TAG);

        const madeBy = () =>
          rows(
            `SELECT id, made_by_id, made_by_backfilled FROM ${COMMIT} ORDER BY id`
          );
        const expected = [
          { id: "c1", made_by_id: "user_matt", made_by_backfilled: true },
          { id: "c2", made_by_id: "user_matt", made_by_backfilled: true },
          { id: "c3", made_by_id: "user_matt", made_by_backfilled: true },
          { id: "draft", made_by_id: null, made_by_backfilled: false },
        ];
        expect(await madeBy()).toEqual(expected);

        await exec(
          `INSERT INTO ${COMMIT} (id, course_id, name, state) VALUES ('old', 'course', 'Old writer', 'committed')`
        );
        expect(
          await rows(
            `SELECT made_by_id, made_by_backfilled FROM ${COMMIT} WHERE id = 'old'`
          )
        ).toEqual([{ made_by_id: null, made_by_backfilled: false }]);
        await exec(`DELETE FROM ${COMMIT} WHERE id = 'old'`);

        const statements = readFileSync(
          join(MIGRATIONS_FOLDER, `${TAG}.sql`),
          "utf-8"
        ).split("--> statement-breakpoint");
        for (const statement of statements) await exec(statement);
        expect(await madeBy()).toEqual(expected);

        await expect(
          exec(`UPDATE ${COMMIT} SET made_by_id = 'nobody' WHERE id = 'c1'`)
        ).rejects.toThrow();
        await expect(
          exec(
            `UPDATE ${COMMIT} SET made_by_backfilled = true WHERE id = 'draft'`
          )
        ).rejects.toThrow();

        await exec(RESTORE_SQL_IN_PR_BODY);
        expect(await rows(`SELECT * FROM ${COMMIT} ORDER BY id`)).toEqual(
          before
        );
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
