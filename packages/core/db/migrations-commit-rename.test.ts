import { readFileSync } from "node:fs";
import { join } from "node:path";
import { asc, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MIGRATIONS_FOLDER,
  MIGRATION_TIMEOUT_MS,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";
import { publishStatusOf } from "../services/commit.js";
import { commits, lessons, learningGoals, sections } from "./schema.js";

const TAG = "0064_rename_course_version_to_commit";
const T = (name: string) => `"course-video-manager_${name}"`;

describe("0064 renames the course version storage to the commit table", () => {
  let testDb: Awaited<ReturnType<typeof migrateUpTo>>;
  const exec = (query: string) => testDb.db.execute(sql.raw(query));

  beforeAll(async () => {
    testDb = await migrateUpTo(TAG);
    await exec(`
      INSERT INTO ${T("course")} (id, name) VALUES ('course', 'Course');
      INSERT INTO ${T("course_version")} (id, course_id, name, commit_state, created_at) VALUES
        ('published', 'course', 'v1', 'published', '2026-01-01'),
        ('committed', 'course', 'v2', 'committed', '2026-01-02'),
        ('pending', 'course', 'v3', 'pending', '2026-01-03'),
        ('draft', 'course', '', 'draft', '2026-01-04');
      INSERT INTO ${T("section")} (id, course_version_id, previous_version_section_id, lineage_id, title, "order") VALUES
        ('s-published', 'published', NULL, 's', 'S', 1),
        ('s-draft', 'draft', 's-published', 's', 'S', 1);
      INSERT INTO ${T("lesson")} (id, section_id, previous_version_lesson_id, lineage_id, title, "order") VALUES
        ('l-published', 's-published', NULL, 'l', 'L', 1),
        ('l-draft', 's-draft', 'l-published', 'l', 'L', 1);
      INSERT INTO ${T("learning_goal")} (id, course_version_id, section_id, title, "order") VALUES
        ('g-draft', 'draft', 's-draft', 'G', 1);
    `);
    await migrateThrough(testDb.db, TAG);
  }, MIGRATION_TIMEOUT_MS);

  afterAll(async () => {
    await testDb.close();
  });

  it("keeps the Draft and every Commit, with its Publish Status", async () => {
    const rows = await testDb.db
      .select({
        id: commits.id,
        name: commits.name,
        commitState: commits.commitState,
      })
      .from(commits)
      .orderBy(asc(commits.createdAt));

    expect(
      rows.map(({ id, name, commitState }) => ({
        id,
        name,
        publishStatus:
          commitState === "draft" ? "draft" : publishStatusOf({ commitState }),
      }))
    ).toEqual([
      { id: "published", name: "v1", publishStatus: "landed" },
      { id: "committed", name: "v2", publishStatus: "none" },
      { id: "pending", name: "v3", publishStatus: "in_progress" },
      { id: "draft", name: "", publishStatus: "draft" },
    ]);
  });

  it("stores a Publish in progress as publishing", async () => {
    const rows = await exec(
      `SELECT id, state FROM ${T("commit")} ORDER BY created_at`
    );
    expect(rows.rows).toEqual([
      { id: "published", state: "published" },
      { id: "committed", state: "committed" },
      { id: "pending", state: "publishing" },
      { id: "draft", state: "draft" },
    ]);
  });

  it("keeps the owner keys and the previous-Commit pointers", async () => {
    expect(
      await testDb.db
        .select({
          id: sections.id,
          commitId: sections.commitId,
          previous: sections.previousCommitSectionId,
        })
        .from(sections)
        .orderBy(asc(sections.id))
    ).toEqual([
      { id: "s-draft", commitId: "draft", previous: "s-published" },
      { id: "s-published", commitId: "published", previous: null },
    ]);
    expect(
      await testDb.db
        .select({ id: lessons.id, previous: lessons.previousCommitLessonId })
        .from(lessons)
        .orderBy(asc(lessons.id))
    ).toEqual([
      { id: "l-draft", previous: "l-published" },
      { id: "l-published", previous: null },
    ]);
    expect(
      await testDb.db
        .select({ id: learningGoals.id, commitId: learningGoals.commitId })
        .from(learningGoals)
    ).toEqual([{ id: "g-draft", commitId: "draft" }]);
  });

  it("still allows one Publish in progress per Course", async () => {
    await expect(
      exec(
        `INSERT INTO ${T("commit")} (id, course_id, name, state) VALUES ('second', 'course', 'v4', 'publishing')`
      )
    ).rejects.toThrow();
  });

  it("leaves no table, column, constraint or index named after the old table", async () => {
    const leftovers = await exec(`
      SELECT relname AS name FROM pg_class WHERE relname LIKE '%course_version%'
      UNION ALL SELECT conname FROM pg_constraint WHERE conname LIKE '%course_version%'
      UNION ALL SELECT table_name || '.' || column_name FROM information_schema.columns
        WHERE table_schema = 'public'
          AND (column_name LIKE '%course_version%' OR column_name LIKE 'previous_version%')
    `);
    expect(leftovers.rows).toEqual([]);
  });

  it("is a no-op when run again", async () => {
    const migration = readFileSync(
      join(MIGRATIONS_FOLDER, `${TAG}.sql`),
      "utf-8"
    );
    for (const statement of migration.split("--> statement-breakpoint")) {
      await exec(statement);
    }
    const count = await exec(`SELECT count(*)::int AS n FROM ${T("commit")}`);
    expect(count.rows).toEqual([{ n: 4 }]);
  });
});
