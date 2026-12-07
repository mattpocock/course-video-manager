import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { generateKeyBetween } from "fractional-indexing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  MIGRATIONS_FOLDER,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const T = (name: string) => `"course-video-manager_${name}"`;

describe("0063 turns Beats into Chapters, on every row set", () => {
  let testDb: Awaited<ReturnType<typeof migrateUpTo>>;
  const exec = (query: string) => testDb.db.execute(sql.raw(query));
  const rows = async (query: string) => (await exec(query)).rows;
  const chapters = async (videoId: string) =>
    rows(
      `SELECT id, name, "order", archived FROM ${T("chapter")} WHERE video_id = '${videoId}' ORDER BY "order" COLLATE "C"`
    );
  const chapterGoals = async (videoId: string) =>
    rows(
      `SELECT ch.name AS chapter, l.learning_goal_id AS goal FROM ${T("chapter_learning_goal")} l
       JOIN ${T("chapter")} ch ON ch.id = l.chapter_id
       WHERE ch.video_id = '${videoId}' ORDER BY ch.name, l.learning_goal_id`
    );
  const comments = async (videoId: string) =>
    rows(
      `SELECT ch.name AS chapter, cm.body, cm.clip_mockup_id, cm.clip_mockup_chapter_id
       FROM ${T("clip_mockup_comment")} cm
       LEFT JOIN ${T("chapter")} ch ON ch.id = cm.chapter_id
       WHERE cm.video_id = '${videoId}' ORDER BY cm.body`
    );
  const activeBeats = async () =>
    rows(`SELECT id FROM ${T("beat")} WHERE NOT archived ORDER BY id`);

  beforeAll(async () => {
    testDb = await migrateUpTo("0063_beats_into_chapters");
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
      INSERT INTO ${T("learning_goal")} (id, course_version_id, title, "order") VALUES
        ('g1', 'draft', 'Goal one', 1),
        ('g2', 'draft', 'Goal two', 2),
        ('g1-commit', 'commit', 'Goal one', 1);
      INSERT INTO ${T("video")} (id, lesson_id, lineage_id, title, original_footage_path) VALUES
        ('planned', 'l-draft', 'a', 'Planned', ''),
        ('both', 'l-draft', 'b', 'Both', ''),
        ('filmed', 'l-draft', 'c', 'Filmed', ''),
        ('planned-commit', 'l-commit', 'a', 'Planned', ''),
        ('standalone', NULL, 'd', 'Standalone', ''),
        ('plain', 'l-draft', 'e', 'No Beats', ''),
        ('intro-only', 'l-draft', 'f', 'Intro only', ''),
        ('hand', 'l-draft', 'g', 'Hand planned', '');

      -- An unfilmed Video planned in Beats: three active Beats out of key
      -- order, an archived one, links, and descriptions (one blank). An
      -- archived Clip and an archived Chapter do not count.
      INSERT INTO ${T("beat")} (id, video_id, kind, title, description, "order", archived) VALUES
        ('p-b2', 'planned', 'walkthrough', 'Walk', 'Show the code', 'a2', false),
        ('p-b1', 'planned', 'definition', 'Define', 'Say what it is', 'a1', false),
        ('p-b3', 'planned', 'quest', 'Quest', '   ', 'a3', false),
        ('p-gone', 'planned', 'reaction', 'Gone', 'Cut', 'a4', true);
      INSERT INTO ${T("beat_learning_goal")} (beat_id, learning_goal_id) VALUES
        ('p-b1', 'g1'), ('p-b1', 'g2'), ('p-b2', 'g2'), ('p-gone', 'g1');
      INSERT INTO ${T("clip")} (id, video_id, video_filename, source_start_time, source_end_time, "order", archived, text) VALUES
        ('p-take', 'planned', 'x.mp4', 0, 1, 'a0', true, '');
      INSERT INTO ${T("chapter")} (id, video_id, name, "order", archived) VALUES
        ('p-old', 'planned', 'Old', 'a0', true);

      -- An unfilmed Video whose Clip Mockup Chapters 0062 already converted
      -- (an Intro above its first divider, then the divider's Chapter): its
      -- Chapters win, and its Beats and their links are dropped.
      INSERT INTO ${T("clip_mockup_chapter")} (id, video_id, name, "order", archived) VALUES
        ('b-divider', 'both', 'Setup', 'a1', true);
      INSERT INTO ${T("chapter")} (id, video_id, name, "order") VALUES
        ('b-intro', 'both', 'Intro', 'd0001'),
        ('b-setup', 'both', 'Setup', 'd0002');
      INSERT INTO ${T("beat")} (id, video_id, title, description, "order") VALUES
        ('b-b1', 'both', 'Beat', 'Note', 'a0');
      INSERT INTO ${T("beat_learning_goal")} (beat_id, learning_goal_id) VALUES
        ('b-b1', 'g1');

      -- An unfilmed Video with Clip Mockups under no divider, so 0062 gave
      -- it only a plain Intro Chapter. Its Beats become its Chapters, and the
      -- Intro's Clip Mockups, comments and links move to the first one.
      INSERT INTO ${T("chapter")} (id, video_id, name, "order") VALUES
        ('i-intro', 'intro-only', 'Intro', 'd0001');
      INSERT INTO ${T("chapter_learning_goal")} (chapter_id, learning_goal_id) VALUES
        ('i-intro', 'g2');
      INSERT INTO ${T("clip_mockup")} (id, video_id, chapter_id, line, image_path, "order") VALUES
        ('i-m1', 'intro-only', 'i-intro', 'Hello', 'a.png', 'a0'),
        ('i-m2', 'intro-only', 'i-intro', 'World', 'b.png', 'a1');
      INSERT INTO ${T("clip_mockup_comment")} (id, video_id, chapter_id, body) VALUES
        ('i-note', 'intro-only', 'i-intro', 'Intro note');
      INSERT INTO ${T("beat")} (id, video_id, title, description, "order") VALUES
        ('i-b1', 'intro-only', 'Open', '', 'a0'),
        ('i-b2', 'intro-only', 'Close', '', 'a1');
      INSERT INTO ${T("beat_learning_goal")} (beat_id, learning_goal_id) VALUES
        ('i-b1', 'g1');

      -- An unfilmed Video with a Chapter added by hand and no Clip Mockups:
      -- its Beats still convert, after the hand Chapter.
      INSERT INTO ${T("chapter")} (id, video_id, name, "order") VALUES
        ('h-own', 'hand', 'Own', 'a0');
      INSERT INTO ${T("beat")} (id, video_id, title, description, "order") VALUES
        ('h-b1', 'hand', 'Planned', '', 'a0');

      -- A filmed Video: its real Chapters stay, its Beats and links go.
      INSERT INTO ${T("clip")} (id, video_id, video_filename, source_start_time, source_end_time, "order", text) VALUES
        ('f-clip', 'filmed', 'x.mp4', 0, 1, 'a1', '');
      INSERT INTO ${T("chapter")} (id, video_id, name, "order") VALUES
        ('f-real', 'filmed', 'Real', 'a0');
      INSERT INTO ${T("beat")} (id, video_id, title, description, "order") VALUES
        ('f-b1', 'filmed', 'Beat', 'Note', 'a0');
      INSERT INTO ${T("beat_learning_goal")} (beat_id, learning_goal_id) VALUES
        ('f-b1', 'g1');

      -- The planned Video, copied into a Commit.
      INSERT INTO ${T("beat")} (id, video_id, title, description, "order") VALUES
        ('pc-b1', 'planned-commit', 'Define', 'Say what it is', 'a1');
      INSERT INTO ${T("beat_learning_goal")} (beat_id, learning_goal_id) VALUES
        ('pc-b1', 'g1-commit');

      -- A Pitch's Standalone Video planned in Beats.
      INSERT INTO ${T("beat")} (id, video_id, title, description, "order") VALUES
        ('s-b1', 'standalone', 'Hook', '', 'a0'),
        ('s-b2', 'standalone', 'Payoff', 'Land it', 'a1');
    `);
    await exec(`SET session_replication_role = DEFAULT`);
    await migrateThrough(testDb.db, "0063_beats_into_chapters");
  }, MIGRATION_TIMEOUT_MS);

  afterAll(async () => {
    await testDb.close();
  });

  it("turns an unfilmed Video's active Beats into Chapters, 1:1, with their titles and in order", async () => {
    const planned = await chapters("planned");
    expect(planned.map((c) => [c.name, c.archived])).toEqual([
      ["Old", true],
      ["Define", false],
      ["Walk", false],
      ["Quest", false],
    ]);
  });

  it("gives converted Chapters fractional keys the app can append after", async () => {
    for (const c of await chapters("planned")) {
      expect(() => generateKeyBetween(String(c.order), null)).not.toThrow();
    }
  });

  it("carries each converted Beat's Learning Goal links over to its Chapter", async () => {
    expect(await chapterGoals("planned")).toEqual([
      { chapter: "Define", goal: "g1" },
      { chapter: "Define", goal: "g2" },
      { chapter: "Walk", goal: "g2" },
    ]);
  });

  it("makes each non-empty Beat Description a Clip Mockup Comment on its Chapter", async () => {
    expect(await comments("planned")).toEqual([
      {
        chapter: "Define",
        body: "Say what it is",
        clip_mockup_id: null,
        clip_mockup_chapter_id: null,
      },
      {
        chapter: "Walk",
        body: "Show the code",
        clip_mockup_id: null,
        clip_mockup_chapter_id: null,
      },
    ]);
  });

  it("drops the Beats of an unfilmed Video that had Clip Mockup Chapters", async () => {
    expect(await chapters("both")).toEqual([
      { id: "b-intro", name: "Intro", order: "d0001", archived: false },
      { id: "b-setup", name: "Setup", order: "d0002", archived: false },
    ]);
    expect(await chapterGoals("both")).toEqual([]);
    expect(await comments("both")).toEqual([]);
  });

  it("replaces 0062's plain Intro Chapter with the Beat Chapters", async () => {
    const all = await chapters("intro-only");
    expect(all.filter((c) => c.archived).map((c) => c.id)).toEqual(["i-intro"]);
    expect(all.filter((c) => !c.archived).map((c) => c.name)).toEqual([
      "Open",
      "Close",
    ]);
    const open = all.find((c) => c.name === "Open")?.id;
    expect(open).toBeDefined();
    expect(
      await rows(
        `SELECT id, chapter_id FROM ${T("clip_mockup")} WHERE video_id = 'intro-only' ORDER BY id`
      )
    ).toEqual([
      { id: "i-m1", chapter_id: open },
      { id: "i-m2", chapter_id: open },
    ]);
    expect(
      (await comments("intro-only")).map((c) => [c.chapter, c.body])
    ).toEqual([["Open", "Intro note"]]);
    expect(
      (await chapterGoals("intro-only")).filter((l) => l.chapter === "Open")
    ).toEqual([
      { chapter: "Open", goal: "g1" },
      { chapter: "Open", goal: "g2" },
    ]);
  });

  it("converts the Beats of an unfilmed Video with hand-made Chapters, after them", async () => {
    expect((await chapters("hand")).map((c) => [c.name, c.archived])).toEqual([
      ["Own", false],
      ["Planned", false],
    ]);
  });

  it("keeps a filmed Video's real Chapters and drops its Beats and links", async () => {
    expect(await chapters("filmed")).toEqual([
      { id: "f-real", name: "Real", order: "a0", archived: false },
    ]);
    expect(await chapterGoals("filmed")).toEqual([]);
    expect(await comments("filmed")).toEqual([]);
  });

  it("converts a Commit's row set like the Draft's, keeping its own goal", async () => {
    expect((await chapters("planned-commit")).map((c) => c.name)).toEqual([
      "Define",
    ]);
    expect(await chapterGoals("planned-commit")).toEqual([
      { chapter: "Define", goal: "g1-commit" },
    ]);
  });

  it("converts a Standalone Video's Beats", async () => {
    expect((await chapters("standalone")).map((c) => c.name)).toEqual([
      "Hook",
      "Payoff",
    ]);
    expect((await comments("standalone")).map((c) => c.body)).toEqual([
      "Land it",
    ]);
  });

  it("makes no Chapter on a Video with no Beats", async () => {
    expect(await chapters("plain")).toEqual([]);
  });

  it("archives every Beat", async () => {
    expect(await activeBeats()).toEqual([]);
  });

  it("is a no-op when run again", async () => {
    const before = await rows(
      `SELECT (SELECT count(*)::int FROM ${T("chapter")}) AS chapters,
              (SELECT count(*)::int FROM ${T("chapter_learning_goal")}) AS links,
              (SELECT count(*)::int FROM ${T("clip_mockup_comment")}) AS comments`
    );
    const migration = readFileSync(
      join(MIGRATIONS_FOLDER, "0063_beats_into_chapters.sql"),
      "utf-8"
    );
    for (const statement of migration.split("--> statement-breakpoint")) {
      await exec(statement);
    }
    expect(
      await rows(
        `SELECT (SELECT count(*)::int FROM ${T("chapter")}) AS chapters,
                (SELECT count(*)::int FROM ${T("chapter_learning_goal")}) AS links,
                (SELECT count(*)::int FROM ${T("clip_mockup_comment")}) AS comments`
      )
    ).toEqual(before);
  });

  it("leaves no temporary table behind", async () => {
    expect(
      await rows(
        `SELECT count(*)::int AS n FROM pg_tables WHERE tablename LIKE 'beat_to_chapter%'`
      )
    ).toEqual([{ n: 0 }]);
  });
});
