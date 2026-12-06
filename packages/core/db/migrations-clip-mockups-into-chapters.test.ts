import { sql } from "drizzle-orm";
import { generateKeyBetween } from "fractional-indexing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const T = (name: string) => `"course-video-manager_${name}"`;

describe("0062 moves Clip Mockups into real Chapters, on every row set", () => {
  let testDb: Awaited<ReturnType<typeof migrateUpTo>>;
  const exec = (query: string) => testDb.db.execute(sql.raw(query));
  const rows = async (query: string) => (await exec(query)).rows;
  const chapters = async (videoId: string) =>
    rows(
      `SELECT id, name, "order", archived FROM ${T("chapter")} WHERE video_id = '${videoId}' ORDER BY "order" COLLATE "C"`
    );
  const mockups = async (videoId: string) =>
    rows(
      `SELECT m.id, ch.name AS chapter, m.archived FROM ${T("clip_mockup")} m
       LEFT JOIN ${T("chapter")} ch ON ch.id = m.chapter_id
       WHERE m.video_id = '${videoId}' ORDER BY m.id`
    );

  beforeAll(async () => {
    testDb = await migrateUpTo("0062_clip_mockups_into_chapters");
    await exec(`SET session_replication_role = replica`);
    await exec(`
      INSERT INTO ${T("course")} (id, name) VALUES ('course', 'Course');
      INSERT INTO ${T("course_version")} (id, course_id, name, commit_state) VALUES
        ('draft', 'course', 'Draft', 'draft'),
        ('commit', 'course', 'v1', 'committed');
      INSERT INTO ${T("section")} (id, course_version_id, lineage_id, title, "order") VALUES
        ('s-draft', 'draft', 's', 'S', 1),
        ('s-commit', 'commit', 's', 'S', 1);
      INSERT INTO ${T("lesson")} (id, section_id, lineage_id, title, "order") VALUES
        ('l-draft', 's-draft', 'l', 'L', 1),
        ('l-commit', 's-commit', 'l', 'L', 1);
      INSERT INTO ${T("video")} (id, lesson_id, lineage_id, title, original_footage_path) VALUES
        ('dividers', 'l-draft', 'a', 'Dividers', ''),
        ('undivided', 'l-draft', 'b', 'Undivided', ''),
        ('filmed', 'l-draft', 'c', 'Filmed', ''),
        ('dividers-commit', 'l-commit', 'a', 'Dividers', ''),
        ('standalone', NULL, 'd', 'Standalone', ''),
        ('retakes', 'l-draft', 'e', 'Archived takes only', ''),
        ('plain', 'l-draft', 'f', 'No Animatic', '');

      -- An unfilmed Video: two leading Clip Mockups, two dividers, an
      -- archived divider (which holds nothing) and a comment on each kind.
      INSERT INTO ${T("clip_mockup")} (id, video_id, line, image_path, "order", archived) VALUES
        ('d-m1', 'dividers', 'One', '1.png', 'a0', false),
        ('d-m2', 'dividers', 'Two', '2.png', 'a1', false),
        ('d-m3', 'dividers', 'Three', '3.png', 'a3', false),
        ('d-m4', 'dividers', 'Four', '4.png', 'a4G', false),
        ('d-m5', 'dividers', 'Five', '5.png', 'a6', false),
        ('d-gone', 'dividers', 'Gone', 'g.png', 'a7', true);
      INSERT INTO ${T("clip_mockup_chapter")} (id, video_id, name, "order", archived) VALUES
        ('d-c1', 'dividers', 'Setup', 'a2', false),
        ('d-c-old', 'dividers', 'Old divider', 'a4', true),
        ('d-c2', 'dividers', 'Payoff', 'a4V', false);
      INSERT INTO ${T("clip_mockup_comment")} (id, video_id, clip_mockup_id, clip_mockup_chapter_id, body) VALUES
        ('d-on-divider', 'dividers', NULL, 'd-c2', 'Divider note'),
        ('d-on-mockup', 'dividers', 'd-m3', NULL, 'Mockup note');

      -- An unfilmed Video with Clip Mockups and no dividers, and an archived
      -- Clip (a discarded take does not make a Video filmed).
      INSERT INTO ${T("clip_mockup")} (id, video_id, line, image_path, "order") VALUES
        ('u-m1', 'undivided', 'One', '1.png', 'a0'),
        ('u-m2', 'undivided', 'Two', '2.png', 'a1');
      INSERT INTO ${T("clip")} (id, video_id, video_filename, source_start_time, source_end_time, "order", archived, text) VALUES
        ('u-take', 'undivided', 'x.mp4', 0, 1, 'a0', true, '');

      -- A filmed Video with both kinds of Chapter.
      INSERT INTO ${T("clip")} (id, video_id, video_filename, source_start_time, source_end_time, "order", text) VALUES
        ('f-clip', 'filmed', 'x.mp4', 0, 1, 'a1', '');
      INSERT INTO ${T("chapter")} (id, video_id, name, "order") VALUES
        ('f-real', 'filmed', 'Real', 'a0');
      INSERT INTO ${T("clip_mockup")} (id, video_id, line, image_path, "order") VALUES
        ('f-m1', 'filmed', 'One', '1.png', 'a0'),
        ('f-m2', 'filmed', 'Two', '2.png', 'a2');
      INSERT INTO ${T("clip_mockup_chapter")} (id, video_id, name, "order") VALUES
        ('f-c1', 'filmed', 'Planned', 'a1');
      INSERT INTO ${T("clip_mockup_comment")} (id, video_id, clip_mockup_id, clip_mockup_chapter_id, body) VALUES
        ('f-on-divider', 'filmed', NULL, 'f-c1', 'Divider note'),
        ('f-on-mockup', 'filmed', 'f-m1', NULL, 'Mockup note');

      -- The same unfilmed Video, copied into a Commit.
      INSERT INTO ${T("clip_mockup")} (id, video_id, line, image_path, "order") VALUES
        ('dc-m1', 'dividers-commit', 'One', '1.png', 'a0'),
        ('dc-m2', 'dividers-commit', 'Two', '2.png', 'a2');
      INSERT INTO ${T("clip_mockup_chapter")} (id, video_id, name, "order") VALUES
        ('dc-c1', 'dividers-commit', 'Setup', 'a1');

      -- A Standalone Video that starts with a divider.
      INSERT INTO ${T("clip_mockup_chapter")} (id, video_id, name, "order") VALUES
        ('s-c1', 'standalone', 'Hook', 'a0'),
        ('s-c2', 'standalone', 'Empty', 'a2');
      INSERT INTO ${T("clip_mockup")} (id, video_id, line, image_path, "order") VALUES
        ('s-m1', 'standalone', 'One', '1.png', 'a1');

      -- Archived Clip Mockups only: nothing to convert.
      INSERT INTO ${T("clip_mockup")} (id, video_id, line, image_path, "order", archived) VALUES
        ('r-m1', 'retakes', 'One', '1.png', 'a0', true);
    `);
    await exec(`SET session_replication_role = DEFAULT`);
    await migrateThrough(testDb.db, "0062_clip_mockups_into_chapters");
  }, MIGRATION_TIMEOUT_MS);

  afterAll(async () => {
    await testDb.close();
  });

  it("turns an unfilmed Video's dividers into Chapters, after an Intro holding the leading Clip Mockups", async () => {
    const dividerChapters = await chapters("dividers");
    expect(dividerChapters.map((c) => c.name)).toEqual([
      "Intro",
      "Setup",
      "Payoff",
    ]);
    expect(dividerChapters.every((c) => c.archived === false)).toBe(true);
    expect(await mockups("dividers")).toEqual([
      { id: "d-gone", chapter: null, archived: true },
      { id: "d-m1", chapter: "Intro", archived: false },
      { id: "d-m2", chapter: "Intro", archived: false },
      { id: "d-m3", chapter: "Setup", archived: false },
      { id: "d-m4", chapter: "Setup", archived: false },
      { id: "d-m5", chapter: "Payoff", archived: false },
    ]);
  });

  it("gives converted Chapters fractional keys the app can append after", async () => {
    for (const c of await chapters("dividers")) {
      expect(() => generateKeyBetween(String(c.order), null)).not.toThrow();
    }
  });

  it("puts an unfilmed Video's undivided Clip Mockups into one Intro, whatever its archived Clips", async () => {
    expect((await chapters("undivided")).map((c) => c.name)).toEqual(["Intro"]);
    expect(await mockups("undivided")).toEqual([
      { id: "u-m1", chapter: "Intro", archived: false },
      { id: "u-m2", chapter: "Intro", archived: false },
    ]);
  });

  it("keeps a filmed Video's real Chapters and archives its Clip Mockups", async () => {
    expect(await chapters("filmed")).toEqual([
      { id: "f-real", name: "Real", order: "a0", archived: false },
    ]);
    expect(await mockups("filmed")).toEqual([
      { id: "f-m1", chapter: null, archived: true },
      { id: "f-m2", chapter: null, archived: true },
    ]);
  });

  it("converts a Commit's row set like the Draft's", async () => {
    expect((await chapters("dividers-commit")).map((c) => c.name)).toEqual([
      "Intro",
      "Setup",
    ]);
    expect(await mockups("dividers-commit")).toEqual([
      { id: "dc-m1", chapter: "Intro", archived: false },
      { id: "dc-m2", chapter: "Setup", archived: false },
    ]);
  });

  it("makes no Intro for a Standalone Video that opens on a divider, and keeps an empty divider as a Chapter", async () => {
    expect((await chapters("standalone")).map((c) => c.name)).toEqual([
      "Hook",
      "Empty",
    ]);
    expect(await mockups("standalone")).toEqual([
      { id: "s-m1", chapter: "Hook", archived: false },
    ]);
  });

  it("makes no Chapter on a Video with no active Animatic", async () => {
    expect(await chapters("retakes")).toEqual([]);
    expect(await chapters("plain")).toEqual([]);
  });

  it("moves a divider's comments to its Chapter on an unfilmed Video, deletes them on a filmed one, and leaves Clip Mockup comments alone", async () => {
    const payoff = (await chapters("dividers")).find(
      (c) => c.name === "Payoff"
    );
    expect(
      await rows(
        `SELECT id, clip_mockup_id, clip_mockup_chapter_id, chapter_id FROM ${T("clip_mockup_comment")} ORDER BY id`
      )
    ).toEqual([
      {
        id: "d-on-divider",
        clip_mockup_id: null,
        clip_mockup_chapter_id: null,
        chapter_id: payoff?.id,
      },
      {
        id: "d-on-mockup",
        clip_mockup_id: "d-m3",
        clip_mockup_chapter_id: null,
        chapter_id: null,
      },
      {
        id: "f-on-mockup",
        clip_mockup_id: "f-m1",
        clip_mockup_chapter_id: null,
        chapter_id: null,
      },
    ]);
  });

  it("archives every Clip Mockup Chapter", async () => {
    expect(
      await rows(
        `SELECT count(*)::int AS n FROM ${T("clip_mockup_chapter")} WHERE NOT archived`
      )
    ).toEqual([{ n: 0 }]);
  });

  it("leaves no temporary table behind", async () => {
    expect(
      await rows(
        `SELECT count(*)::int AS n FROM pg_tables WHERE tablename LIKE 'cmc_%'`
      )
    ).toEqual([{ n: 0 }]);
  });
});
