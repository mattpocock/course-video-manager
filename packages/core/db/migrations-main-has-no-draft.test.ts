import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  MIGRATIONS_FOLDER,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";
import { DRAFT_BRANCH_TRIGGER_SQL } from "./schema-branch-sql.js";

const TAG = "0092_main_has_no_draft";
const table = (name: string) => `"course-video-manager_${name}"`;

const RESTORE_SQL_IN_PR_BODY = readFileSync(
  join(import.meta.dirname, "restore/0092_main_has_no_draft.restore.sql"),
  "utf-8"
);

const SEED = `
  INSERT INTO ${table("course")} (id, name) VALUES
    ('changed', 'Changed'), ('clean', 'Clean'), ('fresh', 'Fresh'),
    ('empty', 'Empty'), ('old', 'Old'), ('taken', 'Taken');
  INSERT INTO ${table("commit")} (id, course_id, name, state, created_at) VALUES
    ('changed-v1', 'changed', 'v1', 'committed', '2026-12-01T00:00:00Z'),
    ('clean-v1', 'clean', 'v1', 'published', '2026-12-01T00:00:00Z'),
    ('old-v1', 'old', 'v1', 'published', '2026-07-01T00:00:00Z'),
    ('taken-v1', 'taken', 'v1', 'committed', '2026-12-01T00:00:00Z');
  INSERT INTO ${table("commit")} (id, course_id, name, state, has_changes) VALUES
    ('changed-draft', 'changed', '', 'draft', true),
    ('clean-draft', 'clean', '', 'draft', false),
    ('fresh-draft', 'fresh', '', 'draft', false),
    ('empty-draft', 'empty', '', 'draft', false),
    ('old-draft', 'old', '', 'draft', false),
    ('taken-draft', 'taken', '', 'draft', true);
  INSERT INTO ${table("branch")} (id, course_id, name, owner_id, head_commit_id, merge_base_commit_id) VALUES
    ('taken-own', 'taken', 'draft', 'user_matt', 'taken-v1', 'taken-v1');
  INSERT INTO ${table("commit")} (id, course_id, name, state, branch_id) VALUES
    ('taken-own-draft', 'taken', 'draft', 'draft', 'taken-own');
  INSERT INTO ${table("section")} (id, commit_id, lineage_id, title, "order", rev) VALUES
    ('s-changed', 'changed-draft', 'section-1', '01', 1, 7),
    ('s-changed-v1', 'changed-v1', 'section-1', '01', 1, 3),
    ('s-clean', 'clean-draft', 'section-2', '01', 1, 4),
    ('s-fresh', 'fresh-draft', 'section-3', '01', 1, 2);
  INSERT INTO ${table("lesson")} (id, section_id, lineage_id, title, "order", rev) VALUES
    ('l-changed', 's-changed', 'lesson-1', '01.01', 1, 11),
    ('l-fresh', 's-fresh', 'lesson-3', '01.01', 1, 1);
  INSERT INTO ${table("video")} (id, lesson_id, lineage_id, title, original_footage_path, rev) VALUES
    ('v-changed', 'l-changed', 'video-1', 'Problem', '', 5);
`;

const EVERY_TREE_ROW = `
  SELECT md5(string_agg(row, ',' ORDER BY row)) AS checksum, count(*)::int AS rows FROM (
    SELECT concat_ws('|', 'commit', id, course_id, name, state, has_changes, created_at) AS row FROM ${table("commit")}
    UNION ALL SELECT concat_ws('|', 'section', id, commit_id, lineage_id, rev) FROM ${table("section")}
    UNION ALL SELECT concat_ws('|', 'lesson', id, section_id, lineage_id, rev) FROM ${table("lesson")}
    UNION ALL SELECT concat_ws('|', 'video', id, lesson_id, lineage_id, rev) FROM ${table("video")}
  ) rows
`;

const draftsByBranch = `
  SELECT d.id AS draft, b.id AS branch, b.name, b.owner_id, b.state,
         b.head_commit_id, b.merge_base_commit_id, b.closed_at IS NOT NULL AS closed
  FROM ${table("commit")} d JOIN ${table("branch")} b ON b.id = d.branch_id
  WHERE d.state = 'draft'
  ORDER BY d.id
`;

const draftsOnMain = `
  SELECT d.id FROM ${table("commit")} d JOIN ${table("branch")} b ON b.id = d.branch_id
  WHERE d.state = 'draft' AND b.name = 'main' ORDER BY d.id
`;

const HEADS = {
  changed: "changed-v1",
  clean: "clean-v1",
  empty: null,
  fresh: null,
  old: "old-v1",
  taken: "taken-v1",
} as const;

describe(`${TAG} moves every Course's Draft off main`, () => {
  it(
    "puts each changed Draft on an open draft Branch and each unchanged one on a closed one, keeps every id and Rev, is a no-op the second time, keeps main Draft-free for an older writer, and is undone by the restore SQL in its PR",
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      try {
        await exec(SEED);
        const mains = await rows(
          `SELECT course_id, id FROM ${table("branch")} WHERE name = 'main' ORDER BY course_id`
        );
        const treeBefore = await rows(EVERY_TREE_ROW);
        expect(await rows(draftsOnMain)).toHaveLength(6);

        await migrateThrough(db, TAG);

        const draftBranch = (
          draft: string,
          head: string | null,
          open: boolean,
          name = "draft"
        ) => ({
          draft,
          branch: `draft-of-${draft}`,
          name,
          owner_id: "user_matt",
          state: open ? "open" : "deleted",
          head_commit_id: head,
          merge_base_commit_id: head,
          closed: !open,
        });
        const expected = [
          draftBranch("changed-draft", "changed-v1", true),
          draftBranch("clean-draft", "clean-v1", false),
          draftBranch("empty-draft", null, false),
          draftBranch("fresh-draft", null, true),
          draftBranch("old-draft", "old-v1", true),
          draftBranch("taken-draft", "taken-v1", true, "main-draft"),
          {
            draft: "taken-own-draft",
            branch: "taken-own",
            name: "draft",
            owner_id: "user_matt",
            state: "open",
            head_commit_id: "taken-v1",
            merge_base_commit_id: "taken-v1",
            closed: false,
          },
        ];
        expect(await rows(draftsByBranch)).toEqual(expected);
        expect(await rows(draftsOnMain)).toEqual([]);
        expect(await rows(EVERY_TREE_ROW)).toEqual(treeBefore);
        expect(
          await rows(
            `SELECT course_id, head_commit_id FROM ${table("branch")} WHERE name = 'main' ORDER BY course_id`
          )
        ).toEqual([
          { course_id: "changed", head_commit_id: "changed-v1" },
          { course_id: "clean", head_commit_id: "clean-v1" },
          { course_id: "empty", head_commit_id: null },
          { course_id: "fresh", head_commit_id: null },
          { course_id: "old", head_commit_id: "old-v1" },
          { course_id: "taken", head_commit_id: "taken-v1" },
        ]);

        const statements = readFileSync(
          join(MIGRATIONS_FOLDER, `${TAG}.sql`),
          "utf-8"
        ).split("--> statement-breakpoint");
        for (const statement of statements) await exec(statement);
        expect(await rows(draftsByBranch)).toEqual(expected);
        expect(await rows(EVERY_TREE_ROW)).toEqual(treeBefore);
        expect(statements.map((s) => s.trim().replace(/;$/, ""))).toContain(
          DRAFT_BRANCH_TRIGGER_SQL[0]
        );

        await exec(`
          INSERT INTO ${table("course")} (id, name) VALUES ('later', 'Later');
          INSERT INTO ${table("commit")} (id, course_id, name, state) VALUES ('later-draft', 'later', '', 'draft');
          INSERT INTO ${table("commit")} (id, course_id, name, state) VALUES ('changed-v2', 'changed', 'v2', 'committed');
        `);
        expect(
          await rows(
            `SELECT b.name, b.state, b.owner_id FROM ${table("commit")} c JOIN ${table("branch")} b ON b.id = c.branch_id WHERE c.id IN ('later-draft', 'changed-v2') ORDER BY c.id`
          )
        ).toEqual([
          { name: "main", state: "open", owner_id: null },
          { name: "draft", state: "open", owner_id: "user_matt" },
        ]);
        await expect(
          exec(
            `INSERT INTO ${table("commit")} (id, course_id, name, state) VALUES ('second-draft', 'changed', '', 'draft')`
          )
        ).rejects.toThrow();
        await exec(`
          DELETE FROM ${table("commit")} WHERE id IN ('later-draft', 'changed-v2');
          DELETE FROM ${table("branch")} WHERE course_id = 'later';
          DELETE FROM ${table("course")} WHERE id = 'later';
          UPDATE ${table("branch")} SET head_commit_id = 'changed-v1' WHERE course_id = 'changed' AND name = 'main';
        `);

        await exec(RESTORE_SQL_IN_PR_BODY);

        expect(await rows(draftsOnMain)).toEqual([
          { id: "changed-draft" },
          { id: "clean-draft" },
          { id: "empty-draft" },
          { id: "fresh-draft" },
          { id: "old-draft" },
          { id: "taken-draft" },
        ]);
        expect(await rows(draftsByBranch)).toEqual([
          ...mains.map((main) => ({
            draft: `${String(main.course_id)}-draft`,
            branch: main.id,
            name: "main",
            owner_id: null,
            state: "open",
            head_commit_id: Object.entries(HEADS).find(
              ([course]) => course === main.course_id
            )?.[1],
            merge_base_commit_id: null,
            closed: false,
          })),
          expected[6],
        ]);
        expect(
          await rows(
            `SELECT count(*)::int AS n FROM ${table("branch")} WHERE id LIKE 'draft-of-%'`
          )
        ).toEqual([{ n: 0 }]);
        expect(await rows(EVERY_TREE_ROW)).toEqual(treeBefore);
        await exec(`
          INSERT INTO ${table("course")} (id, name) VALUES ('older', 'Older');
          INSERT INTO ${table("commit")} (id, course_id, name, state) VALUES ('older-draft', 'older', '', 'draft');
        `);
        expect(
          await rows(
            `SELECT b.name FROM ${table("commit")} c JOIN ${table("branch")} b ON b.id = c.branch_id WHERE c.id = 'older-draft'`
          )
        ).toEqual([{ name: "main" }]);
        await exec(`
          DELETE FROM ${table("commit")} WHERE id = 'older-draft';
          DELETE FROM ${table("branch")} WHERE course_id = 'older';
          DELETE FROM ${table("course")} WHERE id = 'older';
        `);
        expect(
          await rows(
            `SELECT count(*)::int AS n FROM "drizzle"."__drizzle_migrations" WHERE created_at = 1798460667647`
          )
        ).toEqual([{ n: 0 }]);

        await migrateThrough(db, TAG);
        expect(await rows(draftsByBranch)).toEqual(expected);
        expect(await rows(EVERY_TREE_ROW)).toEqual(treeBefore);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
