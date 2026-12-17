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

const TAG = "0082_edit_log_every_write";
const table = (name: string) => `"course-video-manager_${name}"`;

const RESTORE_SQL_IN_PR_BODY = `
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT "edit_entity_kind_valid";
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_entity_kind_valid" CHECK ("course-video-manager_edit"."entity_kind" IN ('section', 'lesson', 'video', 'clip', 'chapter', 'learning-goal', 'clip-mockup', 'overlay', 'clip-web-link', 'posting-queue-entry', 'commit', 'course-member')) NOT VALID;
`;

const NEW_KINDS = [
  "course",
  "pitch",
  "diagram",
  "diagram-component",
  "thumbnail",
  "clip-mockup-comment",
  "video-file",
  "learning-goal-dependency",
  "planning-diagram",
  "placement",
];

const insertEdit = (id: string, kind: string) =>
  `INSERT INTO ${table("edit")} (id, user_id, entity_kind, entity_lineage, action) VALUES ('${id}', 'user_matt', '${kind}', 'lineage-${id}', 'update')`;

describe("The Edit Log covers every write", () => {
  it(
    `${TAG} widens the Edit kinds, keeps every existing Edit, runs twice as a no-op, and is undone by the restore SQL in its PR`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      const editRows = () =>
        rows(
          `SELECT id, entity_kind FROM ${table("edit")} WHERE NOT backfilled ORDER BY id`
        );
      try {
        await exec(insertEdit("edit-0", "lesson"));
        await exec(insertEdit("edit-1", "course-member"));
        for (const kind of NEW_KINDS) {
          await expect(
            exec(insertEdit(`refused-${kind}`, kind))
          ).rejects.toThrow();
        }

        await migrateThrough(db, TAG);
        for (const [i, kind] of NEW_KINDS.entries()) {
          await exec(insertEdit(`edit-new-${i}`, kind));
        }
        await expect(exec(insertEdit("edit-x", "nonsense"))).rejects.toThrow();

        const statements = readFileSync(
          join(MIGRATIONS_FOLDER, `${TAG}.sql`),
          "utf-8"
        ).split("--> statement-breakpoint");
        for (const statement of statements) await exec(statement);

        const after = await editRows();
        expect(after).toHaveLength(2 + NEW_KINDS.length);
        expect(after).toContainEqual({ id: "edit-0", entity_kind: "lesson" });

        await exec(RESTORE_SQL_IN_PR_BODY);
        expect(await editRows()).toEqual(after);
        await expect(exec(insertEdit("edit-y", "pitch"))).rejects.toThrow();
        await exec(insertEdit("edit-z", "lesson"));
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
