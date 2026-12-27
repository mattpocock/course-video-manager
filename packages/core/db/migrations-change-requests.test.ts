import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0087_change_requests";
const table = (name: string) => `"course-video-manager_${name}"`;

const RESTORE_SQL_IN_PR_BODY = `
DROP TABLE IF EXISTS "course-video-manager_change_request";
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT IF EXISTS "edit_entity_kind_valid";
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_entity_kind_valid" CHECK ("course-video-manager_edit"."entity_kind" IN ('section', 'lesson', 'video', 'clip', 'chapter', 'learning-goal', 'clip-mockup', 'overlay', 'clip-web-link', 'posting-queue-entry', 'commit', 'course-member', 'course', 'pitch', 'diagram', 'diagram-component', 'thumbnail', 'clip-mockup-comment', 'video-file', 'learning-goal-dependency', 'planning-diagram', 'placement', 'branch', 'branch-editor', 'conflict')) NOT VALID;
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT IF EXISTS "edit_action_valid";
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_action_valid" CHECK ("course-video-manager_edit"."action" IN ('create', 'update', 'move', 'archive', 'restore', 'delete', 'commit', 'revert', 'publish', 'grant', 'revoke', 'resolve')) NOT VALID;
`;

const EVERY_EDIT = `
  SELECT md5(string_agg(concat_ws('|', id, entity_kind, entity_lineage, action), ',' ORDER BY id)) AS checksum,
         count(*)::int AS edits
  FROM ${table("edit")}
`;

const insertEdit = (id: string, kind: string, action: string) =>
  `INSERT INTO ${table("edit")} (id, user_id, entity_kind, entity_lineage, action) VALUES ('${id}', 'user-1', '${kind}', 'lineage-${id}', '${action}')`;

const insertChangeRequest = (id: string, state = "open", closedAt = "NULL") => `
  INSERT INTO ${table("change_request")}
    (id, course_id, branch_id, title, author_id, state, closed_at)
  VALUES ('${id}', 'course-1', 'branch-1', 'Rework the intro', 'user-1', '${state}', ${closedAt})
`;

describe(`${TAG} stores Change Requests and lets the Edit Log record them`, () => {
  it(
    "keeps every Edit, takes a Change Request, allows one open per Branch, refuses a bad state, cascades with its Branch, is a no-op the second time, and is undone by the restore SQL in its PR",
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
        await exec(insertEdit("edit-0", "conflict", "resolve"));
        await expect(
          exec(insertEdit("refused-kind", "change-request", "create"))
        ).rejects.toThrow();
        await expect(
          exec(insertEdit("refused-merge", "branch", "merge"))
        ).rejects.toThrow();
        await expect(
          exec(insertEdit("refused-close", "lesson", "close"))
        ).rejects.toThrow();
        const before = await rows(EVERY_EDIT);

        await migrateThrough(db, TAG);

        expect(await rows(EVERY_EDIT)).toEqual(before);
        await exec(`
          INSERT INTO ${table("branch")} (id, course_id, name, owner_id, head_commit_id, merge_base_commit_id)
          VALUES ('branch-1', 'course-1', 'rework', 'user-1', 'commit-1', 'commit-1');
        `);
        await exec(insertChangeRequest("cr-1"));
        await expect(exec(insertChangeRequest("cr-2"))).rejects.toThrow();
        await exec(insertChangeRequest("cr-3", "closed", "now()"));
        await expect(
          exec(insertChangeRequest("cr-bad-state", "approved", "now()"))
        ).rejects.toThrow();
        await expect(
          exec(insertChangeRequest("cr-open-closed", "open", "now()"))
        ).rejects.toThrow();
        await exec(
          `UPDATE ${table("change_request")} SET state = 'merged', closed_at = now(), merge_commit_id = 'commit-1', merged_by_id = 'user-1' WHERE id = 'cr-1'`
        );
        await exec(insertChangeRequest("cr-4"));
        await exec(insertEdit("edit-1", "change-request", "create"));
        await exec(insertEdit("edit-2", "change-request", "merge"));
        await exec(insertEdit("edit-3", "change-request", "close"));
        await exec(insertEdit("edit-4", "branch", "merge"));
        expect(
          await rows(
            `SELECT id, state, description, merge_commit_id FROM ${table("change_request")} ORDER BY id`
          )
        ).toEqual([
          {
            id: "cr-1",
            state: "merged",
            description: "",
            merge_commit_id: "commit-1",
          },
          {
            id: "cr-3",
            state: "closed",
            description: "",
            merge_commit_id: null,
          },
          { id: "cr-4", state: "open", description: "", merge_commit_id: null },
        ]);

        await migrateThrough(db, TAG);
        expect(
          await rows(
            `SELECT count(*)::int AS n FROM ${table("change_request")}`
          )
        ).toEqual([{ n: 3 }]);

        await exec(`DELETE FROM ${table("branch")} WHERE id = 'branch-1'`);
        expect(
          await rows(
            `SELECT count(*)::int AS n FROM ${table("change_request")}`
          )
        ).toEqual([{ n: 0 }]);

        const afterMigration = await rows(EVERY_EDIT);
        await exec(RESTORE_SQL_IN_PR_BODY);

        expect(await rows(EVERY_EDIT)).toEqual(afterMigration);
        expect(
          await rows(
            `SELECT to_regclass('public."course-video-manager_change_request"') AS change_request`
          )
        ).toEqual([{ change_request: null }]);
        await expect(
          exec(insertEdit("edit-y", "change-request", "update"))
        ).rejects.toThrow();
        await expect(
          exec(insertEdit("edit-z", "lesson", "merge"))
        ).rejects.toThrow();
        await exec(insertEdit("edit-w", "conflict", "resolve"));
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
