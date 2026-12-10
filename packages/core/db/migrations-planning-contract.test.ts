import { sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  MIGRATIONS_FOLDER,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0066_planning_contract";
const T = (name: string) => `"course-video-manager_${name}"`;

describe(`${TAG} drops what the Planning redesign replaced`, () => {
  let testDb: Awaited<ReturnType<typeof migrateUpTo>>;
  const exec = (query: string) => testDb.db.execute(sql.raw(query));
  const rows = async (query: string) => (await exec(query)).rows;
  const mockups = async () =>
    rows(
      `SELECT m.id, m.video_id, ch.name AS chapter, ch.archived AS chapter_archived, m.archived
       FROM ${T("clip_mockup")} m
       LEFT JOIN ${T("chapter")} ch ON ch.id = m.chapter_id
       ORDER BY m.id`
    );
  const comments = async () =>
    rows(
      `SELECT id, clip_mockup_id, chapter_id FROM ${T("clip_mockup_comment")} ORDER BY id`
    );

  beforeAll(async () => {
    testDb = await migrateUpTo(TAG);
    await exec(`
      INSERT INTO ${T("course")} (id, name) VALUES ('course', 'Course');
      INSERT INTO ${T("commit")} (id, course_id, name, state) VALUES ('draft', 'course', 'Draft', 'draft');
      INSERT INTO ${T("section")} (id, commit_id, lineage_id, title, "order") VALUES ('s', 'draft', 's', 'S', 1);
      INSERT INTO ${T("lesson")} (id, section_id, lineage_id, title, "order") VALUES ('l', 's', 'l', 'L', 1);
      INSERT INTO ${T("learning_goal")} (id, commit_id, title, "order") VALUES ('goal', 'draft', 'Goal', 1);
      INSERT INTO ${T("video")} (id, lesson_id, lineage_id, title, original_footage_path, script) VALUES
        ('planned', 'l', 'a', 'Planned', '', 'An Old Script'),
        ('cleared', 'l', 'b', 'Cleared', '', NULL),
        ('archived-chapters', 'l', 'c', 'Archived Chapters only', '', NULL),
        ('orphaned', 'l', 'd', 'Orphaned', '', NULL),
        ('bare', 'l', 'e', 'No Chapter', '', NULL),
        ('archived-only', 'l', 'f', 'Archived Clip Mockups only', '', NULL),
        ('hidden', 'l', 'g', 'Archived Chapters, active Clip Mockup', '', NULL);

      INSERT INTO ${T("chapter")} (id, video_id, name, "order", archived) VALUES
        ('p-ch', 'planned', 'Setup', 'a0', false),
        ('c-old', 'cleared', 'Old', 'a0', true),
        ('c-ch2', 'cleared', 'Second', 'a2', false),
        ('c-ch1', 'cleared', 'First', 'a1', false),
        ('ac-ch', 'archived-chapters', 'Gone', 'a0', true),
        ('o-ch2', 'orphaned', 'Second', 'a2', false),
        ('o-ch1', 'orphaned', 'First', 'a1', false),
        ('h-old', 'hidden', 'Old', 'a0', true);

      INSERT INTO ${T("clip_mockup")} (id, video_id, chapter_id, line, image_path, "order", archived) VALUES
        ('p-m1', 'planned', 'p-ch', 'One', '1.png', 'a0', false),
        ('c-gone', 'cleared', NULL, 'Gone', 'g.png', 'a0', true),
        ('ac-gone', 'archived-chapters', NULL, 'Gone', 'g.png', 'a0', true),
        ('o-m1', 'orphaned', NULL, 'Lost', 'l.png', 'a0', false),
        ('b-m1', 'bare', NULL, 'Lost', 'l.png', 'a0', false),
        ('b-gone', 'bare', NULL, 'Gone', 'g.png', 'a1', true),
        ('x-gone', 'archived-only', NULL, 'Gone', 'g.png', 'a0', true),
        ('h-m1', 'hidden', NULL, 'Lost', 'l.png', 'a0', false);

      INSERT INTO ${T("clip_mockup_chapter")} (id, video_id, name, "order", archived) VALUES
        ('divider', 'planned', 'Old divider', 'a1', true);
      INSERT INTO ${T("clip_mockup_comment")} (id, video_id, clip_mockup_id, clip_mockup_chapter_id, chapter_id, body) VALUES
        ('on-mockup', 'planned', 'p-m1', NULL, NULL, 'Mockup note'),
        ('on-chapter', 'planned', NULL, NULL, 'p-ch', 'Chapter note'),
        ('on-divider', 'planned', NULL, 'divider', NULL, 'Divider note'),
        ('on-cleared', 'cleared', 'c-gone', NULL, NULL, 'Old note'),
        ('on-dropped', 'archived-only', 'x-gone', NULL, NULL, 'Old note');

      INSERT INTO ${T("beat")} (id, video_id, title, "order", archived) VALUES
        ('beat', 'planned', 'Unconverted', 'a0', true);
      INSERT INTO ${T("beat_learning_goal")} (beat_id, learning_goal_id) VALUES ('beat', 'goal');
    `);
    await migrateThrough(testDb.db, TAG);
  }, MIGRATION_TIMEOUT_MS);

  afterAll(async () => {
    await testDb.close();
  });

  it("drops the Beat, Beat Learning Goal and Clip Mockup Chapter tables", async () => {
    expect(
      await rows(
        `SELECT to_regclass('public.${T("beat")}') AS beat,
                to_regclass('public.${T("beat_learning_goal")}') AS links,
                to_regclass('public.${T("clip_mockup_chapter")}') AS dividers`
      )
    ).toEqual([{ beat: null, links: null, dividers: null }]);
  });

  it("keeps the Old Script", async () => {
    expect(
      await rows(`SELECT script FROM ${T("video")} WHERE id = 'planned'`)
    ).toEqual([{ script: "An Old Script" }]);
  });

  it("drops the comment's Clip Mockup Chapter key, and the comments that hung off one", async () => {
    expect(
      await rows(
        `SELECT column_name FROM information_schema.columns
         WHERE table_name = 'course-video-manager_clip_mockup_comment'
           AND column_name = 'clip_mockup_chapter_id'`
      )
    ).toEqual([]);
    expect(await comments()).toEqual([
      { id: "on-chapter", clip_mockup_id: null, chapter_id: "p-ch" },
      { id: "on-cleared", clip_mockup_id: "c-gone", chapter_id: null },
      { id: "on-mockup", clip_mockup_id: "p-m1", chapter_id: null },
    ]);
  });

  it("gives every Clip Mockup a Chapter of its own Video, and deletes only archived ones on a Video with no Chapter", async () => {
    expect(await mockups()).toEqual([
      {
        id: "ac-gone",
        video_id: "archived-chapters",
        chapter: "Gone",
        chapter_archived: true,
        archived: true,
      },
      {
        id: "b-gone",
        video_id: "bare",
        chapter: "Intro",
        chapter_archived: false,
        archived: true,
      },
      {
        id: "b-m1",
        video_id: "bare",
        chapter: "Intro",
        chapter_archived: false,
        archived: false,
      },
      {
        id: "c-gone",
        video_id: "cleared",
        chapter: "First",
        chapter_archived: false,
        archived: true,
      },
      {
        id: "h-m1",
        video_id: "hidden",
        chapter: "Intro",
        chapter_archived: false,
        archived: false,
      },
      {
        id: "o-m1",
        video_id: "orphaned",
        chapter: "First",
        chapter_archived: false,
        archived: false,
      },
      {
        id: "p-m1",
        video_id: "planned",
        chapter: "Setup",
        chapter_archived: false,
        archived: false,
      },
    ]);
  });

  it("makes the Clip Mockup's Chapter key required", async () => {
    expect(
      await rows(
        `SELECT is_nullable FROM information_schema.columns
         WHERE table_name = 'course-video-manager_clip_mockup' AND column_name = 'chapter_id'`
      )
    ).toEqual([{ is_nullable: "NO" }]);
    await expect(
      exec(
        `INSERT INTO ${T("clip_mockup")} (id, video_id, line, image_path, "order") VALUES ('no-chapter', 'planned', 'X', 'x.png', 'a5')`
      )
    ).rejects.toThrow();
  });

  it("narrows the one-parent check to a Clip Mockup or a Chapter", async () => {
    const insert = (id: string, clipMockupId: string, chapterId: string) =>
      exec(
        `INSERT INTO ${T("clip_mockup_comment")} (id, video_id, clip_mockup_id, chapter_id, body)
         VALUES ('${id}', 'planned', ${clipMockupId}, ${chapterId}, 'x')`
      );
    await expect(insert("both", "'p-m1'", "'p-ch'")).rejects.toThrow();
    await expect(insert("neither", "NULL", "NULL")).rejects.toThrow();
    await insert("mockup-only", "'p-m1'", "NULL");
    await insert("chapter-only", "NULL", "'p-ch'");
    await exec(
      `DELETE FROM ${T("clip_mockup_comment")} WHERE id IN ('mockup-only', 'chapter-only')`
    );
  });

  it("refuses to hard-delete a Chapter that holds Clip Mockups, but a Video or Course delete takes both", async () => {
    await expect(
      exec(`DELETE FROM ${T("chapter")} WHERE id = 'p-ch'`)
    ).rejects.toThrow();

    await exec(`
      INSERT INTO ${T("course")} (id, name) VALUES ('doomed', 'Doomed');
      INSERT INTO ${T("commit")} (id, course_id, name, state) VALUES ('doomed-draft', 'doomed', 'Draft', 'draft');
      INSERT INTO ${T("section")} (id, commit_id, lineage_id, title, "order") VALUES ('ds', 'doomed-draft', 'ds', 'S', 1);
      INSERT INTO ${T("lesson")} (id, section_id, lineage_id, title, "order") VALUES ('dl', 'ds', 'dl', 'L', 1);
      INSERT INTO ${T("video")} (id, lesson_id, lineage_id, title, original_footage_path) VALUES
        ('dv1', 'dl', 'dv1', 'One', ''), ('dv2', 'dl', 'dv2', 'Two', '');
      INSERT INTO ${T("chapter")} (id, video_id, name, "order") VALUES
        ('dv1-ch', 'dv1', 'C', 'a0'), ('dv2-ch', 'dv2', 'C', 'a0');
      INSERT INTO ${T("clip_mockup")} (id, video_id, chapter_id, line, image_path, "order") VALUES
        ('dv1-m', 'dv1', 'dv1-ch', 'X', 'x.png', 'a0'), ('dv2-m', 'dv2', 'dv2-ch', 'X', 'x.png', 'a0');
    `);
    await exec(`DELETE FROM ${T("video")} WHERE id = 'dv1'`);
    await exec(`DELETE FROM ${T("course")} WHERE id = 'doomed'`);
    expect(
      await rows(
        `SELECT id FROM ${T("clip_mockup")} WHERE id IN ('dv1-m', 'dv2-m')`
      )
    ).toEqual([]);
  });

  const constraints = async () =>
    rows(
      `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
       WHERE conname IN ('clip_mockup_comment_one_parent')
          OR (conrelid = '${T("clip_mockup")}'::regclass AND contype = 'f')
       ORDER BY conname`
    );

  it("changes nothing when run again", async () => {
    const before = {
      mockups: await mockups(),
      comments: await comments(),
      constraints: await constraints(),
    };
    const statements = readFileSync(
      join(MIGRATIONS_FOLDER, `${TAG}.sql`),
      "utf-8"
    ).split("--> statement-breakpoint");
    for (const statement of statements) {
      await exec(statement);
    }
    expect({
      mockups: await mockups(),
      comments: await comments(),
      constraints: await constraints(),
    }).toEqual(before);
    expect(before.constraints).toHaveLength(3);
  });
});
