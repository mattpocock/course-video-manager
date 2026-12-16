-- Placements (#3025, spec #3022): where each goal, Lesson and Section box sits
-- on a Course's Planning Diagram, one row per box, keyed by the box's Lineage
-- rather than by a row id, so the layout serves the Draft and every Commit.
--
-- Additive only: one new table. The Planning Diagram documents are read, never
-- written, so the old canvas data stays where it was.
--
-- Backfill, from every stored document:
--   goal     every `cvm-learning-goal` shape on a page: its page x and y, its
--            w and h, keyed by the Lineage of the goal row its `goalId` names
--   lesson   every `cvm-lesson` shape on a page, the same way through `lessonId`
--   section  every `meta.sectionColours` entry: its colour, keyed by the
--            Lineage of the Section row the entry's key names
-- Archived rows count (a box for an archived goal keeps its spot for a
-- Revert). A row id that names no row of that Course is skipped. When two
-- boxes name the same Lineage, the box of a live row wins, then the lowest
-- shape id. Idempotent: a second run inserts nothing.
--
-- Restore SQL is in the PR (and run by migrations-planning-placement.test.ts):
-- dropping the table undoes all of it.
CREATE TABLE IF NOT EXISTS "course-video-manager_planning_placement" (
	"course_id" varchar(255) NOT NULL,
	"kind" text NOT NULL,
	"lineage_id" varchar(255) NOT NULL,
	"x" double precision,
	"y" double precision,
	"w" double precision,
	"h" double precision,
	"colour" text,
	"updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "course-video-manager_planning_placement_course_id_kind_lineage_id_pk" PRIMARY KEY("course_id","kind","lineage_id"),
	CONSTRAINT "course-video-manager_planning_placement_course_id_course-video-manager_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course-video-manager_course"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "planning_placement_kind_valid" CHECK ("course-video-manager_planning_placement"."kind" IN ('goal', 'lesson', 'section')),
	CONSTRAINT "planning_placement_box_has_geometry" CHECK ("course-video-manager_planning_placement"."kind" = 'section' OR ("course-video-manager_planning_placement"."x" IS NOT NULL AND "course-video-manager_planning_placement"."y" IS NOT NULL AND "course-video-manager_planning_placement"."w" IS NOT NULL AND "course-video-manager_planning_placement"."h" IS NOT NULL))
);--> statement-breakpoint
WITH box AS (
  SELECT
    d."course_id",
    r.key AS shape_id,
    r.value->>'type' AS shape_type,
    r.value->'props'->>'goalId' AS goal_id,
    r.value->'props'->>'lessonId' AS lesson_id,
    r.value->>'x' AS x,
    r.value->>'y' AS y,
    r.value->'props'->>'w' AS w,
    r.value->'props'->>'h' AS h
  FROM "course-video-manager_planning_diagram" d
  CROSS JOIN LATERAL jsonb_each(
    CASE WHEN jsonb_typeof(d."document"->'store') = 'object'
      THEN d."document"->'store' ELSE '{}'::jsonb END
  ) r
  WHERE jsonb_typeof(r.value) = 'object'
    AND r.value->>'typeName' = 'shape'
    AND r.value->>'type' IN ('cvm-learning-goal', 'cvm-lesson')
    AND r.value->>'parentId' LIKE 'page:%'
    AND jsonb_typeof(r.value->'x') = 'number'
    AND jsonb_typeof(r.value->'y') = 'number'
    AND jsonb_typeof(r.value->'props'->'w') = 'number'
    AND jsonb_typeof(r.value->'props'->'h') = 'number'
),
placed AS (
  SELECT b."course_id", 'goal' AS kind, g."lineage_id", b.x, b.y, b.w, b.h,
    g."archived" AS archived, b.shape_id
  FROM box b
  JOIN "course-video-manager_learning_goal" g ON g."id" = b.goal_id
  JOIN "course-video-manager_commit" c ON c."id" = g."commit_id"
  WHERE b.shape_type = 'cvm-learning-goal' AND c."course_id" = b."course_id"
  UNION ALL
  SELECT b."course_id", 'lesson' AS kind, l."lineage_id", b.x, b.y, b.w, b.h,
    l."archived" AS archived, b.shape_id
  FROM box b
  JOIN "course-video-manager_lesson" l ON l."id" = b.lesson_id
  JOIN "course-video-manager_section" s ON s."id" = l."section_id"
  JOIN "course-video-manager_commit" c ON c."id" = s."commit_id"
  WHERE b.shape_type = 'cvm-lesson' AND c."course_id" = b."course_id"
)
INSERT INTO "course-video-manager_planning_placement"
  ("course_id", "kind", "lineage_id", "x", "y", "w", "h")
SELECT DISTINCT ON ("course_id", kind, "lineage_id")
  "course_id", kind, "lineage_id", x::double precision, y::double precision,
  w::double precision, h::double precision
FROM placed
ORDER BY "course_id", kind, "lineage_id", archived, shape_id
ON CONFLICT ("course_id", "kind", "lineage_id") DO NOTHING;--> statement-breakpoint
WITH colour AS (
  SELECT d."course_id", e.key AS section_id, e.value #>> '{}' AS colour
  FROM "course-video-manager_planning_diagram" d
  CROSS JOIN LATERAL jsonb_each(
    CASE WHEN jsonb_typeof(d."document"->'store'->'document:document'->'meta'->'sectionColours') = 'object'
      THEN d."document"->'store'->'document:document'->'meta'->'sectionColours'
      ELSE '{}'::jsonb END
  ) e
  WHERE jsonb_typeof(e.value) = 'string'
)
INSERT INTO "course-video-manager_planning_placement"
  ("course_id", "kind", "lineage_id", "colour")
SELECT DISTINCT ON (k."course_id", s."lineage_id")
  k."course_id", 'section', s."lineage_id", k.colour
FROM colour k
JOIN "course-video-manager_section" s ON s."id" = k.section_id
JOIN "course-video-manager_commit" c ON c."id" = s."commit_id"
WHERE c."course_id" = k."course_id"
ORDER BY k."course_id", s."lineage_id", (s."archived_at" IS NOT NULL), k.section_id
ON CONFLICT ("course_id", "kind", "lineage_id") DO NOTHING;
