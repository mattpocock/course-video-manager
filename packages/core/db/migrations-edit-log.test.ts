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

const TAG = "0074_edit_log";
const table = (name: string) => `"course-video-manager_${name}"`;

const RESTORE_SQL_IN_PR_BODY = `
DROP TABLE "course-video-manager_edit";
DROP FUNCTION "course-video-manager_edit_append_only"();
`;

const SEED_COMMITS = `
  INSERT INTO ${table("course")} (id, name) VALUES ('course-1', 'Course One');
  INSERT INTO ${table("commit")} (id, course_id, name, state, created_at) VALUES
    ('commit-draft', 'course-1', '', 'draft', '2026-12-03T00:00:00Z'),
    ('commit-a', 'course-1', 'v1', 'published', '2026-12-01T00:00:00Z'),
    ('commit-b', 'course-1', 'v2', 'committed', '2026-12-02T00:00:00Z');
`;

describe("Edit Log", () => {
  it(
    `${TAG} backfills one commit Edit per Commit as Matt, runs twice as a no-op, refuses UPDATE and DELETE, and is undone by the restore SQL in its PR`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      try {
        await exec(SEED_COMMITS);
        const tablesBefore = await rows(
          `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`
        );

        await migrateThrough(db, TAG);

        const editRows = async () =>
          rows(
            `SELECT user_id, course_id, branch, entity_kind, entity_lineage, action, commit_id, backfilled, extract(epoch from at)::int AS at FROM ${table("edit")} ORDER BY at`
          );
        const expected = [
          {
            user_id: "user_matt",
            course_id: "course-1",
            branch: "main",
            entity_kind: "commit",
            entity_lineage: "commit-a",
            action: "commit",
            commit_id: "commit-a",
            backfilled: true,
            at: 1796083200,
          },
          {
            user_id: "user_matt",
            course_id: "course-1",
            branch: "main",
            entity_kind: "commit",
            entity_lineage: "commit-b",
            action: "commit",
            commit_id: "commit-b",
            backfilled: true,
            at: 1796169600,
          },
        ];
        expect(await editRows()).toEqual(expected);

        const statements = readFileSync(
          join(MIGRATIONS_FOLDER, `${TAG}.sql`),
          "utf-8"
        ).split("--> statement-breakpoint");
        for (const statement of statements) await exec(statement);
        expect(await editRows()).toEqual(expected);

        await expect(
          exec(`UPDATE ${table("edit")} SET action = 'update'`)
        ).rejects.toThrow();
        await expect(exec(`DELETE FROM ${table("edit")}`)).rejects.toThrow();
        expect(await editRows()).toEqual(expected);

        await exec(RESTORE_SQL_IN_PR_BODY);
        expect(
          await rows(
            `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`
          )
        ).toEqual(tablesBefore);
        expect(
          await rows(
            `SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'course-video-manager_edit_append_only'`
          )
        ).toEqual([{ n: 0 }]);
        expect(
          await rows(`SELECT count(*)::int AS n FROM ${table("commit")}`)
        ).toEqual([{ n: 3 }]);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
