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

describe(`${TAG} requires a Clip Mockup's Chapter, and keeps what it replaces`, () => {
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
      `SELECT id, clip_mockup_id, clip_mockup_chapter_id, chapter_id FROM ${T("clip_mockup_comment")} ORDER BY id`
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

  it("keeps the Beat, Beat Learning Goal and Clip Mockup Chapter tables and their rows", async () => {
    expect(
      await rows(
        `SELECT (SELECT count(*)::int FROM ${T("beat")}) AS beats,
                (SELECT count(*)::int FROM ${T("beat_learning_goal")}) AS links,
                (SELECT count(*)::int FROM ${T("clip_mockup_chapter")}) AS dividers`
      )
    ).toEqual([{ beats: 1, links: 1, dividers: 1 }]);
  });

  it("keeps the Old Script", async () => {
    expect(
      await rows(`SELECT script FROM ${T("video")} WHERE id = 'planned'`)
    ).toEqual([{ script: "An Old Script" }]);
  });

  it("keeps the comment's Clip Mockup Chapter key and its comments, and removes only the comments of a removed Clip Mockup", async () => {
    expect(await comments()).toEqual([
      {
        id: "on-chapter",
        clip_mockup_id: null,
        clip_mockup_chapter_id: null,
        chapter_id: "p-ch",
      },
      {
        id: "on-cleared",
        clip_mockup_id: "c-gone",
        clip_mockup_chapter_id: null,
        chapter_id: null,
      },
      {
        id: "on-divider",
        clip_mockup_id: null,
        clip_mockup_chapter_id: "divider",
        chapter_id: null,
      },
      {
        id: "on-mockup",
        clip_mockup_id: "p-m1",
        clip_mockup_chapter_id: null,
        chapter_id: null,
      },
    ]);
  });

  it("copies every Clip Mockup it moves or removes, as it was, into the archive, and the removed ones' comments", async () => {
    expect(
      await rows(
        `SELECT id, video_id, chapter_id, line, archived, reason
         FROM ${T("clip_mockup_archive")} ORDER BY id`
      )
    ).toEqual([
      {
        id: "ac-gone",
        video_id: "archived-chapters",
        chapter_id: null,
        line: "Gone",
        archived: true,
        reason: "moved",
      },
      {
        id: "b-gone",
        video_id: "bare",
        chapter_id: null,
        line: "Gone",
        archived: true,
        reason: "moved",
      },
      {
        id: "b-m1",
        video_id: "bare",
        chapter_id: null,
        line: "Lost",
        archived: false,
        reason: "moved",
      },
      {
        id: "c-gone",
        video_id: "cleared",
        chapter_id: null,
        line: "Gone",
        archived: true,
        reason: "moved",
      },
      {
        id: "h-m1",
        video_id: "hidden",
        chapter_id: null,
        line: "Lost",
        archived: false,
        reason: "moved",
      },
      {
        id: "o-m1",
        video_id: "orphaned",
        chapter_id: null,
        line: "Lost",
        archived: false,
        reason: "moved",
      },
      {
        id: "x-gone",
        video_id: "archived-only",
        chapter_id: null,
        line: "Gone",
        archived: true,
        reason: "removed",
      },
    ]);
    expect(
      await rows(
        `SELECT id, clip_mockup_id, body FROM ${T("clip_mockup_comment_archive")} ORDER BY id`
      )
    ).toEqual([
      { id: "on-dropped", clip_mockup_id: "x-gone", body: "Old note" },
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

  it("keeps the three-parent check", async () => {
    const insert = (
      id: string,
      clipMockupId: string,
      dividerId: string,
      chapterId: string
    ) =>
      exec(
        `INSERT INTO ${T("clip_mockup_comment")} (id, video_id, clip_mockup_id, clip_mockup_chapter_id, chapter_id, body)
         VALUES ('${id}', 'planned', ${clipMockupId}, ${dividerId}, ${chapterId}, 'x')`
      );
    await expect(insert("both", "'p-m1'", "NULL", "'p-ch'")).rejects.toThrow();
    await expect(insert("neither", "NULL", "NULL", "NULL")).rejects.toThrow();
    await insert("mockup-only", "'p-m1'", "NULL", "NULL");
    await insert("chapter-only", "NULL", "NULL", "'p-ch'");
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

  it("is undone by the restore SQL in its PR", async () => {
    for (const statement of RESTORE_SQL_IN_PR_BODY.split(";").filter((x) =>
      x.trim()
    )) {
      await exec(statement);
    }
    expect(
      await rows(
        `SELECT is_nullable FROM information_schema.columns
         WHERE table_name = 'course-video-manager_clip_mockup' AND column_name = 'chapter_id'`
      )
    ).toEqual([{ is_nullable: "YES" }]);
    const restored = await mockups();
    expect(restored.filter((m) => m.chapter === null).map((m) => m.id)).toEqual(
      ["ac-gone", "b-gone", "b-m1", "c-gone", "h-m1", "o-m1", "x-gone"]
    );
    expect(restored.map((m) => m.id)).toContain("p-m1");
    expect((await comments()).map((c) => c.id)).toContain("on-dropped");
  });
});

const RESTORE_SQL_IN_PR_BODY = `
ALTER TABLE "course-video-manager_clip_mockup" ALTER COLUMN "chapter_id" DROP NOT NULL;
ALTER TABLE "course-video-manager_clip_mockup" DROP CONSTRAINT "course-video-manager_clip_mockup_chapter_id_course-video-manager_chapter_id_fk";
ALTER TABLE "course-video-manager_clip_mockup" ADD CONSTRAINT "course-video-manager_clip_mockup_chapter_id_course-video-manager_chapter_id_fk" FOREIGN KEY ("chapter_id") REFERENCES "public"."course-video-manager_chapter"("id") ON DELETE set null;
UPDATE "course-video-manager_clip_mockup" m SET "chapter_id" = a."chapter_id" FROM "course-video-manager_clip_mockup_archive" a WHERE a."id" = m."id" AND a."reason" = 'moved';
INSERT INTO "course-video-manager_clip_mockup" ("id", "video_id", "chapter_id", "line", "image_path", "audio_path", "duration_seconds", "voice_status", "voice_error", "order", "archived", "rev", "created_at") SELECT "id", "video_id", "chapter_id", "line", "image_path", "audio_path", "duration_seconds", "voice_status", "voice_error", "order", "archived", "rev", "created_at" FROM "course-video-manager_clip_mockup_archive" WHERE "reason" = 'removed' ON CONFLICT ("id") DO NOTHING;
INSERT INTO "course-video-manager_clip_mockup_comment" ("id", "video_id", "clip_mockup_id", "clip_mockup_chapter_id", "chapter_id", "body", "created_at", "updated_at") SELECT "id", "video_id", "clip_mockup_id", "clip_mockup_chapter_id", "chapter_id", "body", "created_at", "updated_at" FROM "course-video-manager_clip_mockup_comment_archive" ON CONFLICT ("id") DO NOTHING;
`;
