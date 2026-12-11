-- Clip Mockups join the shared timeline order (#2946, spec #2944): a Clip
-- Mockup's `order` becomes a Fractional Index in the SAME key space as the
-- Video's Clips and Chapters, and its Chapter is whichever active Chapter sits
-- above it. A two-way door: it drops nothing, makes nothing NOT NULL and
-- leaves `chapter_id` as it is (nothing reads it any more; #2846 drops it).
--
-- First, every Clip Mockup, active and archived, is copied as it is into
-- `clip_mockup_archive` (`reason` 'shared-order'). The restore SQL in the PR
-- puts every `order` (and `chapter_id`) back from it.
--
-- Then, on every row set alike (the Draft, each Commit, Standalone Videos),
-- each Clip Mockup gets a new key:
--
-- 1. A Clip Mockup of an active Chapter goes after that Chapter's last active
--    Clip, or straight after the Chapter when it has none, and before the next
--    active Chapter.
-- 2. A Clip Mockup whose Chapter is missing or archived goes above the Video's
--    first active Chapter (after any active Clips already there): where the
--    Animatic shows it today.
-- 3. Archived Clip Mockups follow the same rules, and the Clip Mockups of one
--    Chapter keep their relative order.
--
-- So a Video with no Clips keeps its Chapters and Clip Mockups in today's
-- order.
--
-- THE KEYS. Every Clip Mockup of one slot gets the slot's lower bound (the
-- last Clip, or the Chapter) followed by a fraction: one '0' more than the
-- upper bound has leading zeros past that prefix, then two base-62 digits
-- counting the Clip Mockups (the second never '0'). That is a valid
-- `fractional-indexing` key (the integer part is untouched and the fraction
-- never ends in '0'), it sorts after the lower bound and before the upper one,
-- and the app generates keys around it as usual. A slot with no lower bound
-- borrows `Zz`, the integer just below `a0`, or the smallest integer when the
-- upper bound is not above `Zz`; a Video with neither borrows `a0`.
--
-- Idempotent: it only places Clip Mockups while the archive holds no
-- 'shared-order' copy, so a second run, and a Clip Mockup written by the new
-- code since, are left alone.
CREATE TABLE IF NOT EXISTS "course-video-manager_clip_mockup_archive" (
  LIKE "course-video-manager_clip_mockup" INCLUDING DEFAULTS,
  "reason" text NOT NULL,
  "archived_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  PRIMARY KEY ("id")
);
--> statement-breakpoint
CREATE TEMP TABLE "cmso_mockup" AS
SELECT m."id", m."video_id", m."order" COLLATE "C" AS "old_order",
  ch."id" AS "chapter_id", ch."order" COLLATE "C" AS "chapter_order"
FROM "course-video-manager_clip_mockup" m
LEFT JOIN "course-video-manager_chapter" ch
  ON ch."id" = m."chapter_id" AND ch."video_id" = m."video_id" AND ch."archived" = false
WHERE NOT EXISTS (
  SELECT 1 FROM "course-video-manager_clip_mockup_archive" a WHERE a."reason" = 'shared-order'
);
--> statement-breakpoint
CREATE TEMP TABLE "cmso_slot" AS
SELECT g."video_id", g."chapter_id",
  COALESCE(
    (SELECT max(c."order" COLLATE "C") FROM "course-video-manager_clip" c
     WHERE c."video_id" = g."video_id" AND c."archived" = false
       AND (g."chapter_order" IS NULL OR c."order" COLLATE "C" > g."chapter_order")
       AND (g."next_order" IS NULL OR c."order" COLLATE "C" < g."next_order")),
    g."chapter_order"
  ) AS "lower",
  g."next_order" AS "upper"
FROM (
  SELECT DISTINCT k."video_id", k."chapter_id", k."chapter_order",
    (SELECT min(ch."order" COLLATE "C") FROM "course-video-manager_chapter" ch
     WHERE ch."video_id" = k."video_id" AND ch."archived" = false
       AND (k."chapter_order" IS NULL OR ch."order" COLLATE "C" > k."chapter_order")
    ) AS "next_order"
  FROM "cmso_mockup" k
) g;
--> statement-breakpoint
CREATE TEMP TABLE "cmso_base" AS
SELECT s."video_id", s."chapter_id", s."upper",
  CASE
    WHEN s."lower" IS NOT NULL THEN s."lower"
    WHEN s."upper" IS NULL THEN 'a0'
    WHEN s."upper" > ('Zz' COLLATE "C") THEN 'Zz'
    ELSE 'A' || repeat('0', 26)
  END COLLATE "C" AS "base"
FROM "cmso_slot" s;
--> statement-breakpoint
INSERT INTO "course-video-manager_clip_mockup_archive"
SELECT m.*, 'shared-order'
FROM "course-video-manager_clip_mockup" m
JOIN "cmso_mockup" k ON k."id" = m."id"
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
UPDATE "course-video-manager_clip_mockup" m
SET "order" = p."base"
  || repeat('0', p."zeros" + 1)
  || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', (p."position" - 1) / 61 + 1, 1)
  || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', (p."position" - 1) % 61 + 2, 1)
FROM (
  SELECT k."id", b."base",
    CASE
      WHEN b."upper" IS NOT NULL
        AND length(b."upper") > length(b."base")
        AND left(b."upper", length(b."base")) = b."base"
      THEN length(substr(b."upper", length(b."base") + 1))
        - length(ltrim(substr(b."upper", length(b."base") + 1), '0'))
      ELSE 0
    END AS "zeros",
    ROW_NUMBER() OVER (
      PARTITION BY k."video_id", k."chapter_id"
      ORDER BY k."old_order", k."id"
    )::int AS "position"
  FROM "cmso_mockup" k
  JOIN "cmso_base" b
    ON b."video_id" = k."video_id" AND b."chapter_id" IS NOT DISTINCT FROM k."chapter_id"
) p
WHERE p."id" = m."id";
--> statement-breakpoint
DROP TABLE "cmso_base";
--> statement-breakpoint
DROP TABLE "cmso_slot";
--> statement-breakpoint
DROP TABLE "cmso_mockup";
