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
import { BRANCH_TRIGGERS_SQL } from "./schema-branch-sql.js";

const TAG = "0081_branch_storage";
const COURSE = `"course-video-manager_course"`;
const COMMIT = `"course-video-manager_commit"`;
const BRANCH = `"course-video-manager_branch"`;
const PARENT = `"course-video-manager_commit_parent"`;

const RESTORE_SQL_IN_PR_BODY = `
DROP TRIGGER IF EXISTS "commit_moves_head" ON "course-video-manager_commit";
DROP TRIGGER IF EXISTS "commit_on_branch" ON "course-video-manager_commit";
DROP TRIGGER IF EXISTS "course_main_branch" ON "course-video-manager_course";
DROP FUNCTION IF EXISTS "course-video-manager_commit_moves_head"();
DROP FUNCTION IF EXISTS "course-video-manager_commit_on_branch"();
DROP FUNCTION IF EXISTS "course-video-manager_course_main_branch"();
ALTER TABLE "course-video-manager_commit" DROP COLUMN IF EXISTS "branch_id";
DROP TABLE IF EXISTS "course-video-manager_commit_parent";
DROP TABLE IF EXISTS "course-video-manager_branch_editor";
DROP TABLE IF EXISTS "course-video-manager_branch";
`;

const SEED = `
  INSERT INTO ${COURSE} (id, name) VALUES
    ('a', 'Course A'), ('b', 'Course B'), ('c', 'Course C');
  INSERT INTO ${COMMIT} (id, course_id, name, state, created_at) VALUES
    ('a-draft', 'a', 'Draft', 'draft', '2026-12-01T00:00:00Z'),
    ('a-3', 'a', 'One', 'published', '2026-12-02T00:00:00Z'),
    ('a-1', 'a', 'Two', 'committed', '2026-12-03T00:00:00Z'),
    ('a-2', 'a', 'Three', 'publish_failed', '2026-12-04T00:00:00Z'),
    ('b-draft', 'b', 'Draft', 'draft', '2026-12-01T00:00:00Z');
`;

describe("Branch storage", () => {
  it(
    `${TAG} gives each Course one main Branch at its newest Commit, chains its Commits, puts the Draft on main, runs twice as a no-op, keeps main's head moving, and is undone by the restore SQL in its PR`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      try {
        await exec(SEED);
        const before = await rows(`SELECT * FROM ${COMMIT} ORDER BY id`);

        await migrateThrough(db, TAG);

        const branches = () =>
          rows(
            `SELECT course_id, name, owner_id, state, head_commit_id, merge_base_commit_id, closed_at FROM ${BRANCH} ORDER BY course_id, name`
          );
        const parents = () =>
          rows(
            `SELECT commit_id, parent_id, position FROM ${PARENT} ORDER BY commit_id, position`
          );
        const onMain = () =>
          rows(
            `SELECT c.id FROM ${COMMIT} c JOIN ${BRANCH} b ON b.id = c.branch_id WHERE b.name = 'main' AND b.course_id = c.course_id ORDER BY c.id`
          );
        const main = (course: string, head: string | null) => ({
          course_id: course,
          name: "main",
          owner_id: null,
          state: "open",
          head_commit_id: head,
          merge_base_commit_id: null,
          closed_at: null,
        });
        const expectedBranches = [
          main("a", "a-2"),
          main("b", null),
          main("c", null),
        ];
        const expectedParents = [
          { commit_id: "a-1", parent_id: "a-3", position: 0 },
          { commit_id: "a-2", parent_id: "a-1", position: 0 },
        ];
        const everyRow = [
          { id: "a-1" },
          { id: "a-2" },
          { id: "a-3" },
          { id: "a-draft" },
          { id: "b-draft" },
        ];
        expect(await branches()).toEqual(expectedBranches);
        expect(await parents()).toEqual(expectedParents);
        expect(await onMain()).toEqual(everyRow);

        const statements = readFileSync(
          join(MIGRATIONS_FOLDER, `${TAG}.sql`),
          "utf-8"
        ).split("--> statement-breakpoint");
        for (const statement of statements) await exec(statement);
        expect(await branches()).toEqual(expectedBranches);
        expect(await parents()).toEqual(expectedParents);
        expect(await onMain()).toEqual(everyRow);

        const file = statements.map((s) => s.trim().replace(/;$/, ""));
        for (const statement of BRANCH_TRIGGERS_SQL) {
          expect(file).toContain(statement);
        }

        await exec(
          `INSERT INTO ${COMMIT} (id, course_id, name, state) VALUES ('a-old-writer', 'a', 'Old writer', 'committed')`
        );
        expect(
          await rows(
            `SELECT head_commit_id FROM ${BRANCH} WHERE course_id = 'a'`
          )
        ).toEqual([{ head_commit_id: "a-old-writer" }]);
        expect(
          await rows(
            `SELECT parent_id FROM ${PARENT} WHERE commit_id = 'a-old-writer'`
          )
        ).toEqual([{ parent_id: "a-2" }]);
        await exec(`INSERT INTO ${COURSE} (id, name) VALUES ('d', 'Course D')`);
        expect(
          await rows(`SELECT name FROM ${BRANCH} WHERE course_id = 'd'`)
        ).toEqual([{ name: "main" }]);
        await expect(
          exec(
            `INSERT INTO ${BRANCH} (id, course_id, name) VALUES ('second-main', 'a', 'main')`
          )
        ).rejects.toThrow();
        await exec(`DELETE FROM ${COURSE} WHERE id = 'd'`);
        await exec(`DELETE FROM ${COMMIT} WHERE id = 'a-old-writer'`);
        await exec(
          `UPDATE ${BRANCH} SET head_commit_id = 'a-2' WHERE course_id = 'a'`
        );

        await exec(RESTORE_SQL_IN_PR_BODY);
        expect(await rows(`SELECT * FROM ${COMMIT} ORDER BY id`)).toEqual(
          before
        );
        expect(
          await rows(
            `SELECT tablename FROM pg_tables WHERE tablename IN ('course-video-manager_branch', 'course-video-manager_branch_editor', 'course-video-manager_commit_parent')`
          )
        ).toEqual([]);
        expect(
          await rows(
            `SELECT proname FROM pg_proc WHERE proname LIKE 'course-video-manager_%branch%' OR proname LIKE 'course-video-manager_commit_moves_head'`
          )
        ).toEqual([]);
        await exec(
          `INSERT INTO ${COMMIT} (id, course_id, name, state) VALUES ('after-restore', 'a', 'After', 'committed')`
        );
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
