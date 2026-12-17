import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0085_conflicts";
const table = (name: string) => `"course-video-manager_${name}"`;

const RESTORE_SQL_IN_PR_BODY = `
DROP TABLE IF EXISTS "course-video-manager_conflict";
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT IF EXISTS "edit_entity_kind_valid";
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_entity_kind_valid" CHECK ("course-video-manager_edit"."entity_kind" IN ('section', 'lesson', 'video', 'clip', 'chapter', 'learning-goal', 'clip-mockup', 'overlay', 'clip-web-link', 'posting-queue-entry', 'commit', 'course-member', 'course', 'pitch', 'diagram', 'diagram-component', 'thumbnail', 'clip-mockup-comment', 'video-file', 'learning-goal-dependency', 'planning-diagram', 'placement', 'branch', 'branch-editor')) NOT VALID;
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT IF EXISTS "edit_action_valid";
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_action_valid" CHECK ("course-video-manager_edit"."action" IN ('create', 'update', 'move', 'archive', 'restore', 'delete', 'commit', 'revert', 'publish', 'grant', 'revoke')) NOT VALID;
`;

const EVERY_EDIT = `
  SELECT md5(string_agg(concat_ws('|', id, entity_kind, entity_lineage, action), ',' ORDER BY id)) AS checksum,
         count(*)::int AS edits
  FROM ${table("edit")}
`;

const insertEdit = (id: string, kind: string, action: string) =>
  `INSERT INTO ${table("edit")} (id, user_id, entity_kind, entity_lineage, action) VALUES ('${id}', 'user-1', '${kind}', 'lineage-${id}', '${action}')`;

const insertConflict = (id: string, more = "", values = "") => `
  INSERT INTO ${table("conflict")}
    (id, branch_id, rule, entity_kind, lineage_id, label, field, base, ours, theirs, merged_commit_id${more})
  VALUES ('${id}', 'branch-1', 'field', 'lesson', 'lineage-1', 'Intro', 'title',
          '"Old"', '"Ours"', '"Theirs"', 'commit-1'${values})
`;

describe(`${TAG} stores Conflicts and lets the Edit Log record a resolution`, () => {
  it(
    "keeps every Edit, takes a Conflict and its resolution, refuses a bad rule or resolution, cascades with its Branch, is a no-op the second time, and is undone by the restore SQL in its PR",
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      try {
        await exec(`
          INSERT INTO ${table("course")} (id, name) VALUES ('course-1', 'Course');
          INSERT INTO ${table("user")} (id, name, display_name, kind, is_admin)
          VALUES ('user-1', 'someone', 'Someone', 'person', false);
          INSERT INTO ${table("commit")} (id, course_id, name, state)
          VALUES ('commit-1', 'course-1', 'v1', 'committed');
        `);
        await exec(insertEdit("edit-0", "lesson", "update"));
        await expect(
          exec(insertEdit("refused-kind", "conflict", "update"))
        ).rejects.toThrow();
        await expect(
          exec(insertEdit("refused-action", "lesson", "resolve"))
        ).rejects.toThrow();
        const before = await rows(EVERY_EDIT);

        await migrateThrough(db, TAG);

        expect(await rows(EVERY_EDIT)).toEqual(before);
        await exec(`
          INSERT INTO ${table("branch")} (id, course_id, name, owner_id, head_commit_id, merge_base_commit_id)
          VALUES ('branch-1', 'course-1', 'rework', 'user-1', 'commit-1', 'commit-1');
        `);
        await exec(insertConflict("conflict-1"));
        await exec(
          insertConflict(
            "conflict-2",
            ", resolution, resolved_value, resolved_by_id, resolved_at",
            `, 'edited', '"Mine"', 'user-1', now()`
          )
        );
        await expect(
          exec(insertConflict("bad-resolution", ", resolution", ", 'both'"))
        ).rejects.toThrow();
        await expect(
          exec(
            insertConflict("bad-commit", "", "").replace(
              "'commit-1'",
              "'no-such-commit'"
            )
          )
        ).rejects.toThrow();
        await exec(insertEdit("edit-1", "conflict", "resolve"));
        await expect(
          exec(insertEdit("edit-x", "nonsense", "resolve"))
        ).rejects.toThrow();
        expect(
          await rows(
            `SELECT id, rule, ours, resolution, resolved_value FROM ${table("conflict")} ORDER BY id`
          )
        ).toEqual([
          {
            id: "conflict-1",
            rule: "field",
            ours: "Ours",
            resolution: null,
            resolved_value: null,
          },
          {
            id: "conflict-2",
            rule: "field",
            ours: "Ours",
            resolution: "edited",
            resolved_value: "Mine",
          },
        ]);

        await migrateThrough(db, TAG);
        expect(
          await rows(`SELECT count(*)::int AS n FROM ${table("conflict")}`)
        ).toEqual([{ n: 2 }]);

        await exec(`DELETE FROM ${table("branch")} WHERE id = 'branch-1'`);
        expect(
          await rows(`SELECT count(*)::int AS n FROM ${table("conflict")}`)
        ).toEqual([{ n: 0 }]);

        const afterMigration = await rows(EVERY_EDIT);
        await exec(RESTORE_SQL_IN_PR_BODY);

        expect(await rows(EVERY_EDIT)).toEqual(afterMigration);
        expect(
          await rows(
            `SELECT to_regclass('public."course-video-manager_conflict"') AS conflict`
          )
        ).toEqual([{ conflict: null }]);
        await expect(
          exec(insertEdit("edit-y", "conflict", "update"))
        ).rejects.toThrow();
        await expect(
          exec(insertEdit("edit-z", "lesson", "resolve"))
        ).rejects.toThrow();
        await exec(insertEdit("edit-w", "lesson", "update"));
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
