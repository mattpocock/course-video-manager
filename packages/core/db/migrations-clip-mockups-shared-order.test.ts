import { sql } from "drizzle-orm";
import { generateKeyBetween } from "fractional-indexing";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  MIGRATIONS_FOLDER,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0067_clip_mockups_shared_order";
const T = (name: string) => `"course-video-manager_${name}"`;

const RESTORE_SQL_IN_PR_BODY = `
UPDATE "course-video-manager_clip_mockup" m
SET "order" = a."order", "chapter_id" = a."chapter_id"
FROM "course-video-manager_clip_mockup_archive" a
WHERE a."id" = m."id" AND a."reason" = 'shared-order';
`;

describe(`${TAG} puts Clip Mockups into the Clip and Chapter key space`, () => {
  let testDb: Awaited<ReturnType<typeof migrateUpTo>>;
  const exec = (query: string) => testDb.db.execute(sql.raw(query));
  const rows = async (query: string) => (await exec(query)).rows;

  const allMockups = async () =>
    rows(`SELECT * FROM ${T("clip_mockup")} ORDER BY id`);

  const timeline = async (videoId: string) =>
    (
      await rows(`
        SELECT id, "order" COLLATE "C" AS k FROM ${T("clip")} WHERE video_id = '${videoId}' AND archived = false
        UNION ALL
        SELECT id, "order" COLLATE "C" FROM ${T("chapter")} WHERE video_id = '${videoId}' AND archived = false
        UNION ALL
        SELECT CASE WHEN archived THEN id || ' (archived)' ELSE id END, "order" COLLATE "C"
        FROM ${T("clip_mockup")} WHERE video_id = '${videoId}'
        ORDER BY k
      `)
    ).map((r) => r.id);

  let before: Record<string, unknown>[];

  beforeAll(async () => {
    testDb = await migrateUpTo(TAG);
    await exec(`SET session_replication_role = replica`);
    await exec(`
      INSERT INTO ${T("course")} (id, name) VALUES ('course', 'Course');
      INSERT INTO ${T("commit")} (id, course_id, name, state) VALUES
        ('draft', 'course', 'Draft', 'draft'),
        ('v1', 'course', 'v1', 'committed');
      INSERT INTO ${T("section")} (id, commit_id, lineage_id, title, "order") VALUES
        ('s-draft', 'draft', 's', 'S', 1),
        ('s-v1', 'v1', 's', 'S', 1);
      INSERT INTO ${T("lesson")} (id, section_id, lineage_id, title, "order") VALUES
        ('l-draft', 's-draft', 'l', 'L', 1),
        ('l-v1', 's-v1', 'l', 'L', 1);
      INSERT INTO ${T("video")} (id, lesson_id, lineage_id, title, original_footage_path) VALUES
        ('filmed', 'l-draft', 'a', 'Filmed', ''),
        ('planned', 'l-draft', 'b', 'Planned', ''),
        ('planned-commit', 'l-v1', 'b', 'Planned', ''),
        ('zeros', 'l-draft', 'c', 'Leading zeros', ''),
        ('low', NULL, 'd', 'A Chapter keyed below a0', ''),
        ('bare', NULL, 'e', 'No Chapter, no Clip', ''),
        ('plain', 'l-draft', 'f', 'No Animatic', '');

      -- A part-filmed Video: an unchaptered Clip, an archived Chapter, an
      -- archived Clip, and a Chapter keyed right after its last Clip's key.
      INSERT INTO ${T("chapter")} (id, video_id, name, "order", archived) VALUES
        ('f-ch1', 'filmed', 'One', 'a1', false),
        ('f-old', 'filmed', 'Old', 'a1G', true),
        ('f-ch2', 'filmed', 'Two', 'a2V', false);
      INSERT INTO ${T("clip")} (id, video_id, video_filename, source_start_time, source_end_time, "order", archived, text) VALUES
        ('f-c0', 'filmed', 'x.mp4', 0, 1, 'a0', false, ''),
        ('f-c1', 'filmed', 'x.mp4', 0, 1, 'a1V', false, ''),
        ('f-take', 'filmed', 'x.mp4', 0, 1, 'a2G', true, ''),
        ('f-c2', 'filmed', 'x.mp4', 0, 1, 'a2', false, ''),
        ('f-c3', 'filmed', 'x.mp4', 0, 1, 'a4', false, '');
      INSERT INTO ${T("clip_mockup")} (id, video_id, chapter_id, line, image_path, "order", archived) VALUES
        ('f-m1a', 'filmed', 'f-ch1', 'One A', '1.png', 'a0', false),
        ('f-m1b', 'filmed', 'f-ch1', 'One B', '1.png', 'a1', true),
        ('f-m1c', 'filmed', 'f-ch1', 'One C', '1.png', 'a2', false),
        ('f-orphan', 'filmed', 'f-old', 'Old', 'o.png', 'a0', false),
        ('f-loose', 'filmed', NULL, 'Loose', 'l.png', 'a5', false),
        ('f-m2', 'filmed', 'f-ch2', 'Two', '2.png', 'a0', false);

      -- An unfilmed Video, and the same Video copied into a Commit.
      INSERT INTO ${T("chapter")} (id, video_id, name, "order", archived) VALUES
        ('p-ch1', 'planned', 'One', 'a0', false),
        ('p-ch2', 'planned', 'Two', 'a1', false),
        ('pc-ch1', 'planned-commit', 'One', 'a0', false),
        ('pc-ch2', 'planned-commit', 'Two', 'a1', false);
      INSERT INTO ${T("clip_mockup")} (id, video_id, chapter_id, line, image_path, "order", archived) VALUES
        ('p-m1', 'planned', 'p-ch1', 'One', '1.png', 'a0', false),
        ('p-m2', 'planned', 'p-ch1', 'Two', '2.png', 'a1', false),
        ('p-m3', 'planned', 'p-ch2', 'Three', '3.png', 'a0', false),
        ('p-loose', 'planned', NULL, 'Loose', 'l.png', 'a0', false),
        ('pc-m1', 'planned-commit', 'pc-ch1', 'One', '1.png', 'a0', false),
        ('pc-m2', 'planned-commit', 'pc-ch1', 'Two', '2.png', 'a1', false),
        ('pc-m3', 'planned-commit', 'pc-ch2', 'Three', '3.png', 'a0', false);

      -- The Chapter's key has leading zeros past the Clip's key.
      INSERT INTO ${T("chapter")} (id, video_id, name, "order", archived) VALUES
        ('z-ch', 'zeros', 'One', 'a00V', false);
      INSERT INTO ${T("clip")} (id, video_id, video_filename, source_start_time, source_end_time, "order", archived, text) VALUES
        ('z-c0', 'zeros', 'x.mp4', 0, 1, 'a0', false, '');
      INSERT INTO ${T("clip_mockup")} (id, video_id, chapter_id, line, image_path, "order", archived) VALUES
        ('z-m1', 'zeros', NULL, 'One', '1.png', 'a0', false),
        ('z-m2', 'zeros', NULL, 'Two', '2.png', 'a1', false);

      -- A first Chapter keyed at the start, below a0.
      INSERT INTO ${T("chapter")} (id, video_id, name, "order", archived) VALUES
        ('lo-ch', 'low', 'One', 'Zz', false);
      INSERT INTO ${T("clip_mockup")} (id, video_id, chapter_id, line, image_path, "order", archived) VALUES
        ('lo-m1', 'low', NULL, 'One', '1.png', 'a0', false),
        ('lo-m2', 'low', 'lo-ch', 'Two', '2.png', 'a0', false);

      -- No Chapter and no Clip at all.
      INSERT INTO ${T("clip_mockup")} (id, video_id, chapter_id, line, image_path, "order", archived) VALUES
        ('b-gone', 'bare', NULL, 'Gone', 'g.png', 'a0', true),
        ('b-m1', 'bare', NULL, 'One', '1.png', 'a1', false);

      -- No Clip Mockups: nothing moves.
      INSERT INTO ${T("chapter")} (id, video_id, name, "order", archived) VALUES
        ('pl-ch', 'plain', 'One', 'a0', false);
      INSERT INTO ${T("clip")} (id, video_id, video_filename, source_start_time, source_end_time, "order", archived, text) VALUES
        ('pl-c', 'plain', 'x.mp4', 0, 1, 'a1', false, '');
    `);
    await exec(`SET session_replication_role = DEFAULT`);
    before = await allMockups();
    await migrateThrough(testDb.db, TAG);
  }, MIGRATION_TIMEOUT_MS);

  afterAll(async () => {
    await testDb.close();
  });

  it("copies every Clip Mockup, active and archived, as it was, into the archive", async () => {
    const archive = await rows(
      `SELECT * FROM ${T("clip_mockup_archive")} ORDER BY id`
    );
    expect(archive.map(({ reason }) => reason)).toEqual(
      before.map(() => "shared-order")
    );
    expect(
      archive.map(({ reason: _r, archived_at: _a, ...row }) => row)
    ).toEqual(before);
  });

  it("puts a part-filmed Video's Clip Mockups after their Chapter's last Clip, and the Chapterless ones above the first Chapter", async () => {
    expect(await timeline("filmed")).toEqual([
      "f-c0",
      "f-orphan",
      "f-loose",
      "f-ch1",
      "f-c1",
      "f-c2",
      "f-m1a",
      "f-m1b (archived)",
      "f-m1c",
      "f-ch2",
      "f-c3",
      "f-m2",
    ]);
  });

  it("keeps an unfilmed Video's Chapters and Clip Mockups in today's order, in the Draft and in a Commit", async () => {
    expect(await timeline("planned")).toEqual([
      "p-loose",
      "p-ch1",
      "p-m1",
      "p-m2",
      "p-ch2",
      "p-m3",
    ]);
    expect(await timeline("planned-commit")).toEqual([
      "pc-ch1",
      "pc-m1",
      "pc-m2",
      "pc-ch2",
      "pc-m3",
    ]);
  });

  it("fits Clip Mockups below a next key with leading zeros, or below a first Chapter keyed under a0", async () => {
    expect(await timeline("zeros")).toEqual(["z-c0", "z-m1", "z-m2", "z-ch"]);
    expect(await timeline("low")).toEqual(["lo-m1", "lo-ch", "lo-m2"]);
    expect(await timeline("bare")).toEqual(["b-gone (archived)", "b-m1"]);
    expect(await timeline("plain")).toEqual(["pl-ch", "pl-c"]);
  });

  it("gives every Clip Mockup a valid fractional key the app can generate around", async () => {
    for (const m of await allMockups()) {
      const key = String(m.order);
      expect(() => generateKeyBetween(key, null)).not.toThrow();
      expect(() => generateKeyBetween(null, key)).not.toThrow();
    }
  });

  it("changes nothing but the key: the Chapter key and every other column stay", async () => {
    const after = await allMockups();
    expect(after.map(({ order: _o, ...row }) => row)).toEqual(
      before.map(({ order: _o, ...row }) => row)
    );
  });

  it("changes nothing when run again, not even a Clip Mockup written since", async () => {
    await exec(
      `INSERT INTO ${T("clip_mockup")} (id, video_id, chapter_id, line, image_path, "order") VALUES ('p-new', 'planned', NULL, 'New', 'n.png', 'a5')`
    );
    const settled = await allMockups();
    const statements = readFileSync(
      join(MIGRATIONS_FOLDER, `${TAG}.sql`),
      "utf-8"
    ).split("--> statement-breakpoint");
    for (const statement of statements) {
      await exec(statement);
    }
    expect(await allMockups()).toEqual(settled);
    await exec(`DELETE FROM ${T("clip_mockup")} WHERE id = 'p-new'`);
  });

  it("is undone by the restore SQL in its PR: every key and Chapter key back as they were", async () => {
    await exec(RESTORE_SQL_IN_PR_BODY);
    expect(await allMockups()).toEqual(before);
  });
});
