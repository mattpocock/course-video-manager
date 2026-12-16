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

const TAG = "0077_course_members";
const table = (name: string) => `"course-video-manager_${name}"`;

const RESTORE_SQL_IN_PR_BODY = `
DROP TABLE "course-video-manager_course_member";
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT "edit_entity_kind_valid";
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_entity_kind_valid" CHECK ("course-video-manager_edit"."entity_kind" IN ('section', 'lesson', 'video', 'clip', 'chapter', 'learning-goal', 'clip-mockup', 'overlay', 'clip-web-link', 'posting-queue-entry', 'commit')) NOT VALID;
`;

const SEED = `
  INSERT INTO ${table("course")} (id, name) VALUES ('course-1', 'Course One');
  INSERT INTO ${table("user")} (id, name, display_name, kind) VALUES ('user-ada', 'ada', 'Ada', 'person');
  INSERT INTO ${table("edit")} (id, user_id, course_id, entity_kind, entity_lineage, action)
    VALUES ('edit-1', 'user_matt', 'course-1', 'lesson', 'lineage-1', 'update');
`;

const GRANT = `
  INSERT INTO ${table("course_member")} (id, course_id, user_id, can_merge, granted_by_id)
    VALUES ('member-1', 'course-1', 'user-ada', true, 'user_matt');
  INSERT INTO ${table("edit")} (id, user_id, course_id, entity_kind, entity_lineage, action)
    VALUES ('edit-2', 'user_matt', 'course-1', 'course-member', 'user-ada', 'grant');
`;

describe("Course Members", () => {
  it(
    `${TAG} adds the Course Member table and the course-member Edit kind, runs twice as a no-op, and is undone by the restore SQL in its PR`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      const tables = () =>
        rows(
          `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`
        );
      const editRows = () =>
        rows(
          `SELECT id, entity_kind, action FROM ${table("edit")} ORDER BY id`
        );
      try {
        await exec(SEED);
        await expect(
          exec(
            `INSERT INTO ${table("edit")} (id, user_id, entity_kind, entity_lineage, action) VALUES ('edit-x', 'user_matt', 'course-member', 'user-ada', 'grant')`
          )
        ).rejects.toThrow();
        const tablesBefore = await tables();

        await migrateThrough(db, TAG);
        await exec(GRANT);

        const statements = readFileSync(
          join(MIGRATIONS_FOLDER, `${TAG}.sql`),
          "utf-8"
        ).split("--> statement-breakpoint");
        for (const statement of statements) await exec(statement);

        expect(
          await rows(
            `SELECT course_id, user_id, can_merge, can_publish, granted_by_id FROM ${table("course_member")}`
          )
        ).toEqual([
          {
            course_id: "course-1",
            user_id: "user-ada",
            can_merge: true,
            can_publish: false,
            granted_by_id: "user_matt",
          },
        ]);
        expect(await editRows()).toEqual([
          { id: "edit-1", entity_kind: "lesson", action: "update" },
          { id: "edit-2", entity_kind: "course-member", action: "grant" },
        ]);
        await expect(
          exec(
            `INSERT INTO ${table("course_member")} (id, course_id, user_id, granted_by_id) VALUES ('member-2', 'course-1', 'user-ada', 'user_matt')`
          )
        ).rejects.toThrow();

        await exec(RESTORE_SQL_IN_PR_BODY);
        expect(await tables()).toEqual(tablesBefore);
        expect(await editRows()).toEqual([
          { id: "edit-1", entity_kind: "lesson", action: "update" },
          { id: "edit-2", entity_kind: "course-member", action: "grant" },
        ]);
        await expect(
          exec(
            `INSERT INTO ${table("edit")} (id, user_id, entity_kind, entity_lineage, action) VALUES ('edit-y', 'user_matt', 'course-member', 'user-ada', 'grant')`
          )
        ).rejects.toThrow();
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
