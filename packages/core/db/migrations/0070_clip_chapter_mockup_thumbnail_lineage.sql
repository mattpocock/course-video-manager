-- A Clip, Chapter, Clip Mockup and Thumbnail each get a lineageId (#2997), as
-- a Section, Lesson, Video and (0069) Learning Goal already have: the same row
-- across the Draft and every Commit. A Commit's copy keeps it and a Revert's
-- restored copy keeps it, so whatever named the row before a Revert can find
-- the row that stands for it after. Additive only: each column has a database
-- default, so a writer from before this migration still inserts.
--
-- Backfill, per table. Every row starts as its own lineage (its id). Then each
-- Commit's row takes the id of the Draft row it was copied from, matched within
-- the Course by its Video's lineageId and the columns the Commit copies verbatim
-- and an edit rarely touches:
--   Clip         its take: Video File name, source start and end (not
--                createdAt: older Commits stamped it with the time of the copy)
--   Chapter      its name
--   Clip Mockup  its line and image path
--   Thumbnail    its file path (named by the Draft Thumbnail's id); none without one
-- A match counts only when it is unambiguous: one row of that key in the
-- Commit's Video, and one in the Draft's, a live Draft row winning over
-- archived ones. Any other row keeps its own id, so at worst a Revert across it
-- behaves as before this migration. A row on a Video outside every Course
-- (a standalone Short) keeps its own id.
--
-- Restore SQL is in the PR: dropping the four columns undoes all of it.
--
-- Each column is added empty and filled before it takes its default and NOT
-- NULL: first the matched Commit rows, then every other row with its own id,
-- so no row is rewritten twice. (One UPDATE with a LEFT JOIN onto the matches
-- planned as a nested loop: 62 s for the Chapters on a copy of the data.)
ALTER TABLE "course-video-manager_clip" ADD COLUMN "lineage_id" varchar(255);--> statement-breakpoint
WITH placed AS (
  SELECT x."id", x."archived" AS archived, jsonb_build_array(x."video_filename", x."source_start_time", x."source_end_time") AS match_key, v."lineage_id" AS video_lineage,
    c."id" AS version_id, c."course_id", c."state"
  FROM "course-video-manager_clip" x
  JOIN "course-video-manager_video" v ON v."id" = x."video_id"
  JOIN "course-video-manager_lesson" l ON l."id" = v."lesson_id"
  JOIN "course-video-manager_section" s ON s."id" = l."section_id"
  JOIN "course-video-manager_commit" c ON c."id" = s."commit_id"
),
draft_row AS (
  SELECT
    placed.*,
    count(*) OVER (PARTITION BY "course_id", video_lineage, match_key, archived) AS alike,
    rank() OVER (PARTITION BY "course_id", video_lineage, match_key ORDER BY archived) AS standing
  FROM placed
  WHERE "state" = 'draft'
),
commit_row AS (
  SELECT
    placed.*,
    count(*) OVER (PARTITION BY version_id, video_lineage, match_key) AS alike
  FROM placed
  WHERE "state" <> 'draft'
),
matched AS (
  SELECT cr."id", d."id" AS draft_row_id
  FROM commit_row cr
  JOIN draft_row d
    ON d."course_id" = cr."course_id"
    AND d.video_lineage = cr.video_lineage
    AND d.match_key = cr.match_key
    AND d.standing = 1
    AND d.alike = 1
  WHERE cr.alike = 1
)
UPDATE "course-video-manager_clip" target
SET "lineage_id" = matched.draft_row_id
FROM matched
WHERE target."id" = matched."id";--> statement-breakpoint
UPDATE "course-video-manager_clip" SET "lineage_id" = "id" WHERE "lineage_id" IS NULL;--> statement-breakpoint
ALTER TABLE "course-video-manager_clip" ALTER COLUMN "lineage_id" SET DEFAULT gen_random_uuid()::text;--> statement-breakpoint
ALTER TABLE "course-video-manager_clip" ALTER COLUMN "lineage_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "course-video-manager_chapter" ADD COLUMN "lineage_id" varchar(255);--> statement-breakpoint
WITH placed AS (
  SELECT x."id", x."archived" AS archived, jsonb_build_array(x."name") AS match_key, v."lineage_id" AS video_lineage,
    c."id" AS version_id, c."course_id", c."state"
  FROM "course-video-manager_chapter" x
  JOIN "course-video-manager_video" v ON v."id" = x."video_id"
  JOIN "course-video-manager_lesson" l ON l."id" = v."lesson_id"
  JOIN "course-video-manager_section" s ON s."id" = l."section_id"
  JOIN "course-video-manager_commit" c ON c."id" = s."commit_id"
),
draft_row AS (
  SELECT
    placed.*,
    count(*) OVER (PARTITION BY "course_id", video_lineage, match_key, archived) AS alike,
    rank() OVER (PARTITION BY "course_id", video_lineage, match_key ORDER BY archived) AS standing
  FROM placed
  WHERE "state" = 'draft'
),
commit_row AS (
  SELECT
    placed.*,
    count(*) OVER (PARTITION BY version_id, video_lineage, match_key) AS alike
  FROM placed
  WHERE "state" <> 'draft'
),
matched AS (
  SELECT cr."id", d."id" AS draft_row_id
  FROM commit_row cr
  JOIN draft_row d
    ON d."course_id" = cr."course_id"
    AND d.video_lineage = cr.video_lineage
    AND d.match_key = cr.match_key
    AND d.standing = 1
    AND d.alike = 1
  WHERE cr.alike = 1
)
UPDATE "course-video-manager_chapter" target
SET "lineage_id" = matched.draft_row_id
FROM matched
WHERE target."id" = matched."id";--> statement-breakpoint
UPDATE "course-video-manager_chapter" SET "lineage_id" = "id" WHERE "lineage_id" IS NULL;--> statement-breakpoint
ALTER TABLE "course-video-manager_chapter" ALTER COLUMN "lineage_id" SET DEFAULT gen_random_uuid()::text;--> statement-breakpoint
ALTER TABLE "course-video-manager_chapter" ALTER COLUMN "lineage_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup" ADD COLUMN "lineage_id" varchar(255);--> statement-breakpoint
WITH placed AS (
  SELECT x."id", x."archived" AS archived, jsonb_build_array(x."line", x."image_path") AS match_key, v."lineage_id" AS video_lineage,
    c."id" AS version_id, c."course_id", c."state"
  FROM "course-video-manager_clip_mockup" x
  JOIN "course-video-manager_video" v ON v."id" = x."video_id"
  JOIN "course-video-manager_lesson" l ON l."id" = v."lesson_id"
  JOIN "course-video-manager_section" s ON s."id" = l."section_id"
  JOIN "course-video-manager_commit" c ON c."id" = s."commit_id"
),
draft_row AS (
  SELECT
    placed.*,
    count(*) OVER (PARTITION BY "course_id", video_lineage, match_key, archived) AS alike,
    rank() OVER (PARTITION BY "course_id", video_lineage, match_key ORDER BY archived) AS standing
  FROM placed
  WHERE "state" = 'draft'
),
commit_row AS (
  SELECT
    placed.*,
    count(*) OVER (PARTITION BY version_id, video_lineage, match_key) AS alike
  FROM placed
  WHERE "state" <> 'draft'
),
matched AS (
  SELECT cr."id", d."id" AS draft_row_id
  FROM commit_row cr
  JOIN draft_row d
    ON d."course_id" = cr."course_id"
    AND d.video_lineage = cr.video_lineage
    AND d.match_key = cr.match_key
    AND d.standing = 1
    AND d.alike = 1
  WHERE cr.alike = 1
)
UPDATE "course-video-manager_clip_mockup" target
SET "lineage_id" = matched.draft_row_id
FROM matched
WHERE target."id" = matched."id";--> statement-breakpoint
UPDATE "course-video-manager_clip_mockup" SET "lineage_id" = "id" WHERE "lineage_id" IS NULL;--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup" ALTER COLUMN "lineage_id" SET DEFAULT gen_random_uuid()::text;--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup" ALTER COLUMN "lineage_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "course-video-manager_thumbnail" ADD COLUMN "lineage_id" varchar(255);--> statement-breakpoint
WITH placed AS (
  SELECT x."id", (x."archived_at" IS NOT NULL) AS archived, jsonb_build_array(x."file_path") AS match_key, v."lineage_id" AS video_lineage,
    c."id" AS version_id, c."course_id", c."state"
  FROM "course-video-manager_thumbnail" x
  JOIN "course-video-manager_video" v ON v."id" = x."video_id"
  JOIN "course-video-manager_lesson" l ON l."id" = v."lesson_id"
  JOIN "course-video-manager_section" s ON s."id" = l."section_id"
  JOIN "course-video-manager_commit" c ON c."id" = s."commit_id"
  WHERE x."file_path" IS NOT NULL
),
draft_row AS (
  SELECT
    placed.*,
    count(*) OVER (PARTITION BY "course_id", video_lineage, match_key, archived) AS alike,
    rank() OVER (PARTITION BY "course_id", video_lineage, match_key ORDER BY archived) AS standing
  FROM placed
  WHERE "state" = 'draft'
),
commit_row AS (
  SELECT
    placed.*,
    count(*) OVER (PARTITION BY version_id, video_lineage, match_key) AS alike
  FROM placed
  WHERE "state" <> 'draft'
),
matched AS (
  SELECT cr."id", d."id" AS draft_row_id
  FROM commit_row cr
  JOIN draft_row d
    ON d."course_id" = cr."course_id"
    AND d.video_lineage = cr.video_lineage
    AND d.match_key = cr.match_key
    AND d.standing = 1
    AND d.alike = 1
  WHERE cr.alike = 1
)
UPDATE "course-video-manager_thumbnail" target
SET "lineage_id" = matched.draft_row_id
FROM matched
WHERE target."id" = matched."id";--> statement-breakpoint
UPDATE "course-video-manager_thumbnail" SET "lineage_id" = "id" WHERE "lineage_id" IS NULL;--> statement-breakpoint
ALTER TABLE "course-video-manager_thumbnail" ALTER COLUMN "lineage_id" SET DEFAULT gen_random_uuid()::text;--> statement-breakpoint
ALTER TABLE "course-video-manager_thumbnail" ALTER COLUMN "lineage_id" SET NOT NULL;
