-- The Planning redesign's contract, first half (#2846, ADR 0065, contract-first
-- under ADR 0026): every Clip Mockup now has to have a Chapter. A two-way door:
-- it drops nothing, and it keeps a copy of every row it changes.
--
-- Makes `clip_mockup.chapter_id` required, with no ON DELETE action
-- (hard-deleting a Chapter that holds Clip Mockups is refused; deleting the
-- Video takes both).
--
-- It does NOT drop `beat`, `beat_learning_goal`, `clip_mockup_chapter`, the
-- comment's `clip_mockup_chapter_id` or its three-parent check. Their rows are
-- the record of each Clip Mockup's original grouping, so the move below can be
-- undone. The code stopped reading and writing them in #2845, and the Drizzle
-- schema no longer declares them. A later migration drops them, once Matt has
-- tried this for a month.
--
-- First, the rows 0062 left without a home, on every row set alike (the
-- Draft, each Commit, Standalone Videos):
--
-- 1. An active Clip Mockup with no Chapter goes into the first active Chapter
--    of its Video, in timeline order. A Video with no active Chapter gets one,
--    named "Intro", keyed `d00zz` (a valid fractional key that sorts after
--    every key the app or 0062 made, so the app appends after it).
-- 2. An archived Clip Mockup with no Chapter goes into the first Chapter of
--    its Video, active ones first.
-- 3. An archived Clip Mockup on a Video with no Chapter at all has nothing to
--    hang on. It is removed from `clip_mockup`, and its comments with it.
--
-- Every Clip Mockup in 1-3 is first copied, as it was, into
-- `clip_mockup_archive` (`reason` 'moved' or 'removed'), and the comments in 3
-- into `clip_mockup_comment_archive`. Neither archive has a foreign key, so
-- nothing cascades into them. A moved Clip Mockup keeps its order key.
-- Idempotent: every step is guarded, so a second run changes nothing.
CREATE TABLE IF NOT EXISTS "course-video-manager_clip_mockup_archive" (
  LIKE "course-video-manager_clip_mockup" INCLUDING DEFAULTS,
  "reason" text NOT NULL,
  "archived_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  PRIMARY KEY ("id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "course-video-manager_clip_mockup_comment_archive" (
  LIKE "course-video-manager_clip_mockup_comment" INCLUDING DEFAULTS,
  "archived_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  PRIMARY KEY ("id")
);
--> statement-breakpoint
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
INSERT INTO "course-video-manager_clip_mockup_archive"
SELECT m.*,
  CASE WHEN EXISTS (
    SELECT 1 FROM "course-video-manager_chapter" ch WHERE ch."video_id" = m."video_id"
  ) THEN 'moved' ELSE 'removed' END
FROM "course-video-manager_clip_mockup" m
WHERE m."chapter_id" IS NULL
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "course-video-manager_clip_mockup_comment_archive"
SELECT c.*
FROM "course-video-manager_clip_mockup_comment" c
JOIN "course-video-manager_clip_mockup" m ON m."id" = c."clip_mockup_id"
WHERE m."chapter_id" IS NULL AND m."archived" = true
  AND NOT EXISTS (
    SELECT 1 FROM "course-video-manager_chapter" ch WHERE ch."video_id" = m."video_id"
  )
ON CONFLICT ("id") DO NOTHING;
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
ALTER TABLE "course-video-manager_clip_mockup" ALTER COLUMN "chapter_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup" DROP CONSTRAINT IF EXISTS "course-video-manager_clip_mockup_chapter_id_course-video-manager_chapter_id_fk";--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup" ADD CONSTRAINT "course-video-manager_clip_mockup_chapter_id_course-video-manager_chapter_id_fk" FOREIGN KEY ("chapter_id") REFERENCES "public"."course-video-manager_chapter"("id") ON DELETE no action ON UPDATE no action;
