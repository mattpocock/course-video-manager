-- A Learning Goal gets a lineageId (#2931), as a Section, Lesson and Video
-- already have: the same goal across the Draft and every Commit. A Commit's
-- copy keeps it, so a Revert can move each Planning Diagram goal box onto the
-- restored goal of the same lineage. Additive only: the column has a database
-- default, so a writer from before this migration still inserts goals.
--
-- Backfill. Every goal starts as its own lineage (its id). Then each Commit's
-- goal takes the id of the Draft goal it was copied from, matched within the
-- Course by title and Lesson (by the Lesson's lineageId; no Lesson matches no
-- Lesson). A match counts only when it is unambiguous: one goal of that title
-- and Lesson in the Commit, and one in the Draft, a live Draft goal winning
-- over archived ones. Any other goal keeps its own id, so at worst a Revert
-- across it leaves a box on the archived goal, as before this migration.
--
-- Restore SQL is in the PR: dropping the column undoes all of it.
--
-- The column is added empty and filled by one UPDATE before it takes its
-- default and NOT NULL, so no row is rewritten twice.
ALTER TABLE "course-video-manager_learning_goal" ADD COLUMN "lineage_id" varchar(255);--> statement-breakpoint
WITH goal AS (
  SELECT
    g."id",
    g."title",
    g."archived",
    l."lineage_id" AS lesson_lineage,
    c."id" AS version_id,
    c."course_id",
    c."state"
  FROM "course-video-manager_learning_goal" g
  LEFT JOIN "course-video-manager_lesson" l ON l."id" = g."lesson_id"
  JOIN "course-video-manager_commit" c ON c."id" = COALESCE(
    g."commit_id",
    (SELECT s."commit_id" FROM "course-video-manager_section" s WHERE s."id" = g."section_id")
  )
),
draft_goal AS (
  SELECT
    goal.*,
    count(*) OVER (PARTITION BY "course_id", "title", lesson_lineage, "archived") AS alike,
    rank() OVER (PARTITION BY "course_id", "title", lesson_lineage ORDER BY "archived") AS standing
  FROM goal
  WHERE "state" = 'draft'
),
commit_goal AS (
  SELECT
    goal.*,
    count(*) OVER (PARTITION BY version_id, "title", lesson_lineage) AS alike
  FROM goal
  WHERE "state" <> 'draft'
),
matched AS (
  SELECT cg."id", d."id" AS draft_goal_id
  FROM commit_goal cg
  JOIN draft_goal d
    ON d."course_id" = cg."course_id"
    AND d."title" = cg."title"
    AND d.lesson_lineage IS NOT DISTINCT FROM cg.lesson_lineage
    AND d.standing = 1
    AND d.alike = 1
  WHERE cg.alike = 1
)
UPDATE "course-video-manager_learning_goal" target
SET "lineage_id" = COALESCE(matched.draft_goal_id, every_goal."id")
FROM "course-video-manager_learning_goal" every_goal
LEFT JOIN matched ON matched."id" = every_goal."id"
WHERE target."id" = every_goal."id";--> statement-breakpoint
ALTER TABLE "course-video-manager_learning_goal" ALTER COLUMN "lineage_id" SET DEFAULT gen_random_uuid()::text;--> statement-breakpoint
ALTER TABLE "course-video-manager_learning_goal" ALTER COLUMN "lineage_id" SET NOT NULL;
