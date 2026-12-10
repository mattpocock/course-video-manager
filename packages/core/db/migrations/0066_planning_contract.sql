-- The Planning redesign's contract (#2846, ADR 0065, contract-first under
-- ADR 0026). Destructive, and last: the code already serving stopped reading
-- and writing every dropped table and column in #2845.
--
-- Drops `beat_learning_goal`, `beat` and `clip_mockup_chapter`, and the
-- comment's Clip Mockup Chapter key; narrows the comment's one-parent check to
-- a Clip Mockup or a Chapter; makes `clip_mockup.chapter_id` required, with no
-- ON DELETE action (hard-deleting a Chapter that holds Clip Mockups is refused;
-- deleting the Video takes both). `video.script` (the Old Script) stays.
--
-- First, the rows 0062 left without a home, on every row set alike (the
-- Draft, each Commit, Standalone Videos):
--
-- 1. An active Clip Mockup with no Chapter goes into the first active Chapter
--    of its Video, in timeline order. A Video with no active Chapter gets one,
--    named "Intro", keyed `d00zz` (a valid fractional key that sorts after
--    every key the app or 0062 made, so the app appends after it).
-- 2. An archived Clip Mockup with no Chapter goes into the first Chapter of
--    its Video, active ones first. On a Video with no Chapter at all it is
--    deleted, and its comments with it: archived is deleted to the app (no
--    verb restores a Clip Mockup), and there is nothing to hang it on.
-- 3. A comment pinned to a Clip Mockup Chapter is deleted. 0062 moved those on
--    active dividers; what is left hangs off archived ones.
--
-- A moved Clip Mockup keeps its order key. Idempotent: every step is guarded,
-- so a second run changes nothing.
INSERT INTO "course-video-manager_chapter" ("id", "video_id", "name", "order", "archived")
SELECT gen_random_uuid()::text, v."video_id", 'Intro', 'd00zz', false
FROM (
  SELECT DISTINCT m."video_id"
  FROM "course-video-manager_clip_mockup" m
  WHERE m."chapter_id" IS NULL AND m."archived" = false
    AND NOT EXISTS (
      SELECT 1 FROM "course-video-manager_chapter" ch
      WHERE ch."video_id" = m."video_id" AND ch."archived" = false
    )
) v;
--> statement-breakpoint
UPDATE "course-video-manager_clip_mockup" m
SET "chapter_id" = (
  SELECT ch."id" FROM "course-video-manager_chapter" ch
  WHERE ch."video_id" = m."video_id" AND ch."archived" = false
  ORDER BY ch."order", ch."id"
  LIMIT 1
)
WHERE m."chapter_id" IS NULL AND m."archived" = false;
--> statement-breakpoint
UPDATE "course-video-manager_clip_mockup" m
SET "chapter_id" = (
  SELECT ch."id" FROM "course-video-manager_chapter" ch
  WHERE ch."video_id" = m."video_id"
  ORDER BY ch."archived", ch."order", ch."id"
  LIMIT 1
)
WHERE m."chapter_id" IS NULL AND m."archived" = true;
--> statement-breakpoint
DELETE FROM "course-video-manager_clip_mockup"
WHERE "chapter_id" IS NULL AND "archived" = true;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'course-video-manager_clip_mockup_comment'
      AND column_name = 'clip_mockup_chapter_id'
  ) THEN
    DELETE FROM "course-video-manager_clip_mockup_comment"
    WHERE "clip_mockup_chapter_id" IS NOT NULL;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup_comment" DROP CONSTRAINT IF EXISTS "clip_mockup_comment_one_parent";--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup_comment" DROP COLUMN IF EXISTS "clip_mockup_chapter_id";--> statement-breakpoint
DROP TABLE IF EXISTS "course-video-manager_beat_learning_goal";--> statement-breakpoint
DROP TABLE IF EXISTS "course-video-manager_beat";--> statement-breakpoint
DROP TABLE IF EXISTS "course-video-manager_clip_mockup_chapter";--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup_comment" ADD CONSTRAINT "clip_mockup_comment_one_parent" CHECK (num_nonnulls("course-video-manager_clip_mockup_comment"."clip_mockup_id", "course-video-manager_clip_mockup_comment"."chapter_id") = 1);--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup" ALTER COLUMN "chapter_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup" DROP CONSTRAINT IF EXISTS "course-video-manager_clip_mockup_chapter_id_course-video-manager_chapter_id_fk";--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup" ADD CONSTRAINT "course-video-manager_clip_mockup_chapter_id_course-video-manager_chapter_id_fk" FOREIGN KEY ("chapter_id") REFERENCES "public"."course-video-manager_chapter"("id") ON DELETE no action ON UPDATE no action;
