-- Beats give way to Chapters (#2844, ADR 0065). Data only: `beat` and
-- `beat_learning_goal` stay until the contract ticket drops them, so the code
-- still serving keeps working.
--
-- The rules run per Video, on every row, so they cover the Draft, each Commit
-- and Standalone Videos alike. "Filmed" means at least one active Clip.
--
-- Unfilmed, without Clip Mockup Chapters: each active Beat becomes a real
-- Chapter with its title, in order. Its Learning Goal links carry over to the
-- Chapter, and a non-empty Beat Description becomes a Clip Mockup Comment on
-- it. Beat kind is dropped. If 0062 gave the Video a plain "Intro" Chapter
-- (its Clip Mockups sat under no divider), the Beat Chapters replace it: the
-- Intro's Clip Mockups, comments and Learning Goal links move to the first
-- Beat Chapter, and the Intro is archived.
--
-- Unfilmed, with Clip Mockup Chapters: the Chapters 0062 made from them win,
-- and its Beats and their links are dropped. 0062 archived every Clip Mockup
-- Chapter and named each new Chapter after one, with a `d00` key, so a Video
-- "had Clip Mockup Chapters" when an active `d00` Chapter shares its name with
-- one of its Clip Mockup Chapters.
--
-- Filmed: real Chapters are untouched, and its Beats and their links are
-- dropped.
--
-- Then every Beat is archived. "Dropped" Beat links are not carried over;
-- their rows stay, on archived Beats, until the contract drops the table.
--
-- The converted Chapters' keys are `d00` plus two base-62 digits, one per
-- position, as in 0062: valid fractional keys that sort after every key the
-- app has made on a Video, so they follow any Chapter the author added by
-- hand. The archived Intro's key may repeat; nothing indexes it.
--
-- Idempotent: a second run finds no active Beat, so it converts nothing.
CREATE TEMP TABLE "beat_to_chapter" AS
SELECT gen_random_uuid()::text AS "new_id", b."id" AS "beat_id", b."video_id",
  b."title", b."description",
  ROW_NUMBER() OVER (PARTITION BY b."video_id" ORDER BY b."order" COLLATE "C", b."id")::int AS "position"
FROM "course-video-manager_beat" b
WHERE b."archived" = false
  AND NOT EXISTS (
    SELECT 1 FROM "course-video-manager_clip" c
    WHERE c."video_id" = b."video_id" AND c."archived" = false
  )
  AND NOT EXISTS (
    SELECT 1 FROM "course-video-manager_chapter" ch
    JOIN "course-video-manager_clip_mockup_chapter" d
      ON d."video_id" = ch."video_id" AND d."name" = ch."name"
    WHERE ch."video_id" = b."video_id" AND ch."archived" = false
      AND ch."order" LIKE 'd00%'
  );
--> statement-breakpoint
CREATE TEMP TABLE "beat_to_chapter_intro" AS
SELECT i."id" AS "intro_id", c."new_id" AS "first_id"
FROM "course-video-manager_chapter" i
JOIN "beat_to_chapter" c ON c."video_id" = i."video_id" AND c."position" = 1
WHERE i."archived" = false AND i."name" = 'Intro' AND i."order" LIKE 'd00%';
--> statement-breakpoint
INSERT INTO "course-video-manager_chapter" ("id", "video_id", "name", "order", "archived")
SELECT "new_id", "video_id", "title",
  'd00'
    || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', ("position" - 1) / 62 + 1, 1)
    || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', ("position" - 1) % 62 + 1, 1),
  false
FROM "beat_to_chapter";
--> statement-breakpoint
INSERT INTO "course-video-manager_chapter_learning_goal" ("chapter_id", "learning_goal_id")
SELECT c."new_id", l."learning_goal_id"
FROM "beat_to_chapter" c
JOIN "course-video-manager_beat_learning_goal" l ON l."beat_id" = c."beat_id"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "course-video-manager_clip_mockup_comment" ("id", "video_id", "chapter_id", "body")
SELECT gen_random_uuid()::text, "video_id", "new_id", "description"
FROM "beat_to_chapter"
WHERE btrim("description") <> '';
--> statement-breakpoint
UPDATE "course-video-manager_clip_mockup" m
SET "chapter_id" = x."first_id"
FROM "beat_to_chapter_intro" x
WHERE m."chapter_id" = x."intro_id";
--> statement-breakpoint
UPDATE "course-video-manager_clip_mockup_comment" cm
SET "chapter_id" = x."first_id"
FROM "beat_to_chapter_intro" x
WHERE cm."chapter_id" = x."intro_id";
--> statement-breakpoint
INSERT INTO "course-video-manager_chapter_learning_goal" ("chapter_id", "learning_goal_id")
SELECT x."first_id", l."learning_goal_id"
FROM "beat_to_chapter_intro" x
JOIN "course-video-manager_chapter_learning_goal" l ON l."chapter_id" = x."intro_id"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE "course-video-manager_chapter" ch
SET "archived" = true
FROM "beat_to_chapter_intro" x
WHERE ch."id" = x."intro_id";
--> statement-breakpoint
UPDATE "course-video-manager_beat" SET "archived" = true WHERE "archived" = false;
--> statement-breakpoint
DROP TABLE "beat_to_chapter_intro";
--> statement-breakpoint
DROP TABLE "beat_to_chapter";
