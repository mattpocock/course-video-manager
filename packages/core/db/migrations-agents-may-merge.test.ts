import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0088_agents_may_merge";
const table = (name: string) => `"course-video-manager_${name}"`;

const RESTORE_SQL_IN_PR_BODY = readFileSync(
  join(import.meta.dirname, "restore/0088_agents_may_merge.restore.sql"),
  "utf-8"
);

const EVERY_COURSE = `
  SELECT md5(string_agg(concat_ws('|', id, name, slug, archived, memory, role, created_at), ',' ORDER BY id)) AS checksum,
         count(*)::int AS courses
  FROM ${table("course")}
`;

const EVERY_EDIT = `
  SELECT md5(string_agg(concat_ws('|', id, at, user_id, course_id, branch, entity_kind, entity_lineage, action, commit_id, job_id, backfilled), ',' ORDER BY id)) AS checksum,
         count(*)::int AS edits
  FROM ${table("edit")}
`;

const columnsNamed = `
  SELECT table_name, column_name FROM information_schema.columns
  WHERE (table_name, column_name) IN (('course-video-manager_course', 'agents_may_merge'), ('course-video-manager_edit', 'note'))
  ORDER BY table_name
`;

describe(`${TAG} adds the Course's Agents may merge setting and the Edit's note`, () => {
  it(
    "keeps every Course and Edit, starts every Course off, takes a note, is a no-op the second time, and is undone by the restore SQL in its PR",
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      try {
        await exec(`
          INSERT INTO ${table("course")} (id, name, role) VALUES ('course-1', 'Course', 'revenue'), ('course-2', 'Other', NULL);
          INSERT INTO ${table("user")} (id, name, display_name, kind, is_admin)
          VALUES ('user-1', 'someone', 'Someone', 'person', false);
          INSERT INTO ${table("edit")} (id, user_id, course_id, entity_kind, entity_lineage, action)
          VALUES ('edit-1', 'user-1', 'course-1', 'change-request', 'cr-1', 'merge');
        `);
        const courses = await rows(EVERY_COURSE);
        const edits = await rows(EVERY_EDIT);

        await migrateThrough(db, TAG);

        expect(await rows(EVERY_COURSE)).toEqual(courses);
        expect(await rows(EVERY_EDIT)).toEqual(edits);
        expect(
          await rows(
            `SELECT id, agents_may_merge FROM ${table("course")} ORDER BY id`
          )
        ).toEqual([
          { id: "course-1", agents_may_merge: false },
          { id: "course-2", agents_may_merge: false },
        ]);
        expect(
          await rows(`SELECT id, note FROM ${table("edit")} ORDER BY id`)
        ).toEqual([{ id: "edit-1", note: null }]);
        await exec(
          `INSERT INTO ${table("course")} (id, name) VALUES ('course-3', 'New')`
        );
        await exec(
          `UPDATE ${table("course")} SET agents_may_merge = true WHERE id = 'course-2'`
        );
        await expect(
          exec(
            `UPDATE ${table("course")} SET agents_may_merge = NULL WHERE id = 'course-1'`
          )
        ).rejects.toThrow();
        await exec(`
          INSERT INTO ${table("edit")} (id, user_id, course_id, entity_kind, entity_lineage, action, note)
          VALUES ('edit-2', 'user-1', 'course-2', 'change-request', 'cr-2', 'merge', 'Approved by Matt on the board');
        `);
        expect(
          await rows(
            `SELECT id, agents_may_merge FROM ${table("course")} ORDER BY id`
          )
        ).toEqual([
          { id: "course-1", agents_may_merge: false },
          { id: "course-2", agents_may_merge: true },
          { id: "course-3", agents_may_merge: false },
        ]);

        await migrateThrough(db, TAG);
        expect(
          await rows(`SELECT id, note FROM ${table("edit")} ORDER BY id`)
        ).toEqual([
          { id: "edit-1", note: null },
          { id: "edit-2", note: "Approved by Matt on the board" },
        ]);

        const coursesAfter = await rows(EVERY_COURSE);
        const editsAfter = await rows(EVERY_EDIT);
        await exec(RESTORE_SQL_IN_PR_BODY);

        expect(await rows(EVERY_COURSE)).toEqual(coursesAfter);
        expect(await rows(EVERY_EDIT)).toEqual(editsAfter);
        expect(await rows(columnsNamed)).toEqual([]);
        expect(
          await rows(
            `SELECT count(*)::int AS n FROM "drizzle"."__drizzle_migrations" WHERE created_at = 1797448947443`
          )
        ).toEqual([{ n: 0 }]);

        await migrateThrough(db, TAG);
        expect(await rows(columnsNamed)).toEqual([
          {
            table_name: "course-video-manager_course",
            column_name: "agents_may_merge",
          },
          { table_name: "course-video-manager_edit", column_name: "note" },
        ]);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
