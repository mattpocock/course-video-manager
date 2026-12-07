-- Beats give way to Chapters (#2844, ADR 0065). Data only: `beat` and
-- `beat_learning_goal` stay until the contract ticket drops them, so the code
-- still serving keeps working.
--
-- The rules run per Video, on every row, so they cover the Draft, each Commit
-- and Standalone Videos alike. "Filmed" means at least one active Clip.
--
-- Unfilmed, with no active Chapter: each active Beat becomes a real Chapter
-- with its title, in order. Its Learning Goal links carry over to the
-- Chapter, and a non-empty Beat Description becomes a Clip Mockup Comment on
-- it. Beat kind is dropped.
--
-- Unfilmed, with an active Chapter (0062 converted its Clip Mockup Chapters,
-- or the author planned Chapters by hand): the Chapters win, and its Beats and
-- their links are dropped.
--
-- Filmed: real Chapters are untouched, and its Beats and their links are
-- dropped.
--
-- Then every Beat is archived. "Dropped" Beat links are not carried over;
-- their rows stay, on archived Beats, until the contract drops the table.
--
-- The converted Chapters' keys are `d00` plus two base-62 digits, one per
-- position, as in 0062: valid fractional keys that sort after every key the
-- app has made on a Video, so they follow any archived Clip already there.
-- A Video converted here has no active Chapter, so no key can clash with one.
--
-- Idempotent: a second run finds no active Beat, so it converts nothing.
CREATE TEMP TABLE "btc_chapter" AS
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
    WHERE ch."video_id" = b."video_id" AND ch."archived" = false
  );
--> statement-breakpoint
INSERT INTO "course-video-manager_chapter" ("id", "video_id", "name", "order", "archived")
SELECT "new_id", "video_id", "title",
  'd00'
    || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', ("position" - 1) / 62 + 1, 1)
    || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', ("position" - 1) % 62 + 1, 1),
  false
FROM "btc_chapter";
--> statement-breakpoint
INSERT INTO "course-video-manager_chapter_learning_goal" ("chapter_id", "learning_goal_id")
SELECT c."new_id", l."learning_goal_id"
FROM "btc_chapter" c
JOIN "course-video-manager_beat_learning_goal" l ON l."beat_id" = c."beat_id"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "course-video-manager_clip_mockup_comment" ("id", "video_id", "chapter_id", "body")
SELECT gen_random_uuid()::text, "video_id", "new_id", "description"
FROM "btc_chapter"
WHERE btrim("description") <> '';
--> statement-breakpoint
UPDATE "course-video-manager_beat" SET "archived" = true WHERE "archived" = false;
--> statement-breakpoint
DROP TABLE "btc_chapter";
