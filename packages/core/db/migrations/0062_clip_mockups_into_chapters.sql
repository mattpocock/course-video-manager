-- Every Clip Mockup moves into a real Chapter of its Video (#2842, ADR 0065).
-- Data only: `clip_mockup_chapter` and the comment's key to it stay until the
-- contract ticket drops them, so the code still serving keeps working.
--
-- The rules run per Video, on every row, so they cover the Draft, each Commit
-- and Standalone Videos alike. "Filmed" means at least one active Clip.
--
-- Unfilmed: each active Clip Mockup Chapter becomes a real Chapter with its
-- name, in order. Each active Clip Mockup moves into the Chapter of the last
-- divider above it; those above the first divider, or on a Video with none, go
-- into a new first Chapter named "Intro". A divider's comments move to its new
-- Chapter. A Clip Mockup keeps its order key: it still sorts correctly among
-- the Clip Mockups of its Chapter.
--
-- Filmed: real Chapters are untouched, active Clip Mockups are archived, and
-- comments on dividers are deleted.
--
-- Then every Clip Mockup Chapter is archived.
--
-- The converted Chapters' keys are `d00` plus two base-62 digits, one per
-- position. They are valid fractional keys (a five-character integer key) that
-- sort after every key the app has made on a Video, so they follow any real
-- Chapter or archived Clip already there, and the app appends after them.
CREATE TEMP TABLE "cmc_video" AS
SELECT v."id" AS "video_id",
  EXISTS (
    SELECT 1 FROM "course-video-manager_clip" c
    WHERE c."video_id" = v."id" AND c."archived" = false
  ) AS "filmed"
FROM "course-video-manager_video" v
WHERE EXISTS (SELECT 1 FROM "course-video-manager_clip_mockup" m WHERE m."video_id" = v."id")
  OR EXISTS (SELECT 1 FROM "course-video-manager_clip_mockup_chapter" d WHERE d."video_id" = v."id");
--> statement-breakpoint
CREATE TEMP TABLE "cmc_chapter" (
  "new_id" varchar(255) PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "video_id" varchar(255) NOT NULL,
  "clip_mockup_chapter_id" varchar(255),
  "name" text NOT NULL,
  "source_order" varchar(255) COLLATE "C"
);
--> statement-breakpoint
INSERT INTO "cmc_chapter" ("video_id", "clip_mockup_chapter_id", "name", "source_order")
SELECT k."video_id", NULL, 'Intro', NULL
FROM "cmc_video" k
WHERE k."filmed" = false
  AND EXISTS (
    SELECT 1 FROM "course-video-manager_clip_mockup" m
    WHERE m."video_id" = k."video_id" AND m."archived" = false
      AND NOT EXISTS (
        SELECT 1 FROM "course-video-manager_clip_mockup_chapter" d
        WHERE d."video_id" = m."video_id" AND d."archived" = false
          AND d."order" < m."order"
      )
  );
--> statement-breakpoint
INSERT INTO "cmc_chapter" ("video_id", "clip_mockup_chapter_id", "name", "source_order")
SELECT d."video_id", d."id", d."name", d."order"
FROM "course-video-manager_clip_mockup_chapter" d
JOIN "cmc_video" k ON k."video_id" = d."video_id"
WHERE k."filmed" = false AND d."archived" = false;
--> statement-breakpoint
INSERT INTO "course-video-manager_chapter" ("id", "video_id", "name", "order", "archived")
SELECT "new_id", "video_id", "name",
  'd00'
    || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', ("position" - 1) / 62 + 1, 1)
    || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', ("position" - 1) % 62 + 1, 1),
  false
FROM (
  SELECT *, ROW_NUMBER() OVER (
    PARTITION BY "video_id"
    ORDER BY "source_order" NULLS FIRST, "clip_mockup_chapter_id"
  )::int AS "position"
  FROM "cmc_chapter"
) numbered;
--> statement-breakpoint
UPDATE "course-video-manager_clip_mockup" m
SET "chapter_id" = (
  SELECT c."new_id" FROM "cmc_chapter" c
  WHERE c."video_id" = m."video_id"
    AND (c."source_order" IS NULL OR c."source_order" < m."order")
  ORDER BY c."source_order" DESC NULLS LAST, c."clip_mockup_chapter_id" DESC
  LIMIT 1
)
FROM "cmc_video" k
WHERE k."video_id" = m."video_id" AND k."filmed" = false AND m."archived" = false;
--> statement-breakpoint
UPDATE "course-video-manager_clip_mockup_comment" cm
SET "chapter_id" = c."new_id", "clip_mockup_chapter_id" = NULL
FROM "cmc_chapter" c
WHERE cm."clip_mockup_chapter_id" = c."clip_mockup_chapter_id";
--> statement-breakpoint
DELETE FROM "course-video-manager_clip_mockup_comment" cm
USING "cmc_video" k
WHERE cm."video_id" = k."video_id" AND k."filmed" = true
  AND cm."clip_mockup_chapter_id" IS NOT NULL;
--> statement-breakpoint
UPDATE "course-video-manager_clip_mockup" m
SET "archived" = true
FROM "cmc_video" k
WHERE k."video_id" = m."video_id" AND k."filmed" = true AND m."archived" = false;
--> statement-breakpoint
UPDATE "course-video-manager_clip_mockup_chapter" SET "archived" = true WHERE "archived" = false;
--> statement-breakpoint
DROP TABLE "cmc_chapter";
--> statement-breakpoint
DROP TABLE "cmc_video";
