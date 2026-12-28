-- The Scribbles (#3027, spec #3022): each Course's stored Planning Diagram
-- document keeps only its free shapes (notes, rectangles, drawings and free
-- arrows). Goal and Lesson boxes are drawn from Placements (0076), keyed by
-- Lineage, and arrows between two goals from the Learning Goal Dependencies.
--
-- Rewrites stored data (migration — Matt merges). Reversible: the restore SQL
-- in the PR (run verbatim by migrations-planning-scribbles.test.ts) puts every
-- document and every Placement this moved back as it was.
--
-- 1. Two legacy columns on each document row, never read by the app:
--      legacy_document    the document as it was, copied before anything else
--      legacy_placements  { goal Lineage: { x, y } } of each goal Placement
--                         step 4 turns relative, as it was before
-- 2. A Placement for any goal or Lesson box that still lacks one (0076 ran
--    the same backfill; boxes drawn since then wrote their own). A goal box
--    inside a Lesson box keeps its spot relative to that box.
-- 3. The same for Section colours still only in the document's meta.
-- 4. A goal box still on the page whose goal (the Draft's live goal of that
--    Lineage) belongs to a Lesson with a Placement: its Placement becomes
--    relative to the Lesson's box. Since #3026 the canvas draws such a goal
--    inside its Lesson's box and reads the Placement as relative; until now
--    the document's shape parent told it the Placement was still absolute,
--    and that marker goes in step 5. A goal that sat outside the box is then
--    clamped into it by the canvas, as #3026 does for a goal moved by the CLI.
-- 5. The document is rewritten to its Scribbles, and its Rev bumped so an
--    open tab reloads:
--      dropped   every goal and Lesson box; every arrow with both ends bound
--                to goal boxes, and its bindings; meta.trayDeletion,
--                meta.lessonChanges and meta.sectionColours
--      moved     a shape inside a dropped box goes onto the box's parent,
--                where it was on screen
--      renamed   a free arrow's binding to a box points at the box's
--                Lineage-keyed shape id (`shape:goal-<Lineage>`,
--                `shape:lesson-<Lineage>`), so it binds wherever the box is
--                drawn
-- Idempotent: a second run changes nothing.
ALTER TABLE "course-video-manager_planning_diagram" ADD COLUMN IF NOT EXISTS "legacy_document" jsonb;--> statement-breakpoint
ALTER TABLE "course-video-manager_planning_diagram" ADD COLUMN IF NOT EXISTS "legacy_placements" jsonb;--> statement-breakpoint
UPDATE "course-video-manager_planning_diagram"
SET "legacy_document" = "document"
WHERE "legacy_document" IS NULL;--> statement-breakpoint
WITH rec AS (
  SELECT d."course_id", r.key, r.value
  FROM "course-video-manager_planning_diagram" d
  CROSS JOIN LATERAL jsonb_each(
    CASE WHEN jsonb_typeof(d."document"->'store') = 'object'
      THEN d."document"->'store' ELSE '{}'::jsonb END
  ) r
  WHERE jsonb_typeof(r.value) = 'object'
),
box AS (
  SELECT
    b."course_id",
    b.key AS shape_id,
    b.value->>'type' AS shape_type,
    b.value->'props'->>'goalId' AS goal_id,
    b.value->'props'->>'lessonId' AS lesson_id,
    b.value->>'x' AS x,
    b.value->>'y' AS y,
    b.value->'props'->>'w' AS w,
    b.value->'props'->>'h' AS h
  FROM rec b
  WHERE b.value->>'typeName' = 'shape'
    AND b.value->>'type' IN ('cvm-learning-goal', 'cvm-lesson')
    AND (
      b.value->>'parentId' LIKE 'page:%'
      OR (
        b.value->>'type' = 'cvm-learning-goal'
        AND EXISTS (
          SELECT 1 FROM rec p
          WHERE p."course_id" = b."course_id"
            AND p.key = b.value->>'parentId'
            AND p.value->>'type' = 'cvm-lesson'
            AND p.value->>'parentId' LIKE 'page:%'
        )
      )
    )
    AND jsonb_typeof(b.value->'x') = 'number'
    AND jsonb_typeof(b.value->'y') = 'number'
    AND jsonb_typeof(b.value->'props'->'w') = 'number'
    AND jsonb_typeof(b.value->'props'->'h') = 'number'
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
ON CONFLICT ("course_id", "kind", "lineage_id") DO NOTHING;--> statement-breakpoint
WITH page_goal AS (
  SELECT d."id" AS diagram_id, d."course_id", r.value->'props'->>'goalId' AS goal_id
  FROM "course-video-manager_planning_diagram" d
  CROSS JOIN LATERAL jsonb_each(
    CASE WHEN jsonb_typeof(d."document"->'store') = 'object'
      THEN d."document"->'store' ELSE '{}'::jsonb END
  ) r
  WHERE jsonb_typeof(r.value) = 'object'
    AND r.value->>'typeName' = 'shape'
    AND r.value->>'type' = 'cvm-learning-goal'
    AND r.value->>'parentId' LIKE 'page:%'
),
moving AS (
  SELECT DISTINCT ON (pg."course_id", live."lineage_id")
    pg.diagram_id, pg."course_id", live."lineage_id",
    gp."x" AS goal_x, gp."y" AS goal_y, lp."x" AS lesson_x, lp."y" AS lesson_y
  FROM page_goal pg
  JOIN "course-video-manager_learning_goal" named ON named."id" = pg.goal_id
  JOIN "course-video-manager_learning_goal" live
    ON live."lineage_id" = named."lineage_id" AND NOT live."archived"
  JOIN "course-video-manager_commit" c
    ON c."id" = live."commit_id" AND c."course_id" = pg."course_id" AND c."state" = 'draft'
  JOIN "course-video-manager_lesson" l ON l."id" = live."lesson_id"
  JOIN "course-video-manager_planning_placement" lp
    ON lp."course_id" = pg."course_id" AND lp."kind" = 'lesson' AND lp."lineage_id" = l."lineage_id"
  JOIN "course-video-manager_planning_placement" gp
    ON gp."course_id" = pg."course_id" AND gp."kind" = 'goal' AND gp."lineage_id" = live."lineage_id"
  JOIN "course-video-manager_planning_diagram" d ON d."id" = pg.diagram_id
  WHERE NOT (COALESCE(d."legacy_placements", '{}'::jsonb) ? live."lineage_id")
  ORDER BY pg."course_id", live."lineage_id", live."id"
),
kept_copy AS (
  UPDATE "course-video-manager_planning_diagram" d
  SET "legacy_placements" = COALESCE(d."legacy_placements", '{}'::jsonb) || m.originals
  FROM (
    SELECT diagram_id, jsonb_object_agg(
      "lineage_id", jsonb_build_object('x', goal_x, 'y', goal_y)
    ) AS originals
    FROM moving
    GROUP BY diagram_id
  ) m
  WHERE d."id" = m.diagram_id
  RETURNING d."id"
)
UPDATE "course-video-manager_planning_placement" p
SET "x" = m.goal_x - m.lesson_x, "y" = m.goal_y - m.lesson_y,
  "updated_at" = CURRENT_TIMESTAMP
FROM moving m
WHERE p."course_id" = m."course_id" AND p."kind" = 'goal'
  AND p."lineage_id" = m."lineage_id";--> statement-breakpoint
WITH RECURSIVE rec AS (
  SELECT d."id" AS diagram_id, d."course_id", r.key, r.value
  FROM "course-video-manager_planning_diagram" d
  CROSS JOIN LATERAL jsonb_each(
    CASE WHEN jsonb_typeof(d."document"->'store') = 'object'
      THEN d."document"->'store' ELSE '{}'::jsonb END
  ) r
),
box AS (
  SELECT diagram_id, "course_id", key, value
  FROM rec
  WHERE jsonb_typeof(value) = 'object'
    AND value->>'typeName' = 'shape'
    AND value->>'type' IN ('cvm-learning-goal', 'cvm-lesson')
),
box_id AS (
  SELECT b.diagram_id, b.key, 'shape:goal-' || g."lineage_id" AS lineage_key
  FROM box b
  JOIN "course-video-manager_learning_goal" g ON g."id" = b.value->'props'->>'goalId'
  JOIN "course-video-manager_commit" c ON c."id" = g."commit_id" AND c."course_id" = b."course_id"
  WHERE b.value->>'type' = 'cvm-learning-goal'
  UNION ALL
  SELECT b.diagram_id, b.key, 'shape:lesson-' || l."lineage_id"
  FROM box b
  JOIN "course-video-manager_lesson" l ON l."id" = b.value->'props'->>'lessonId'
  JOIN "course-video-manager_section" s ON s."id" = l."section_id"
  JOIN "course-video-manager_commit" c ON c."id" = s."commit_id" AND c."course_id" = b."course_id"
  WHERE b.value->>'type' = 'cvm-lesson'
),
binding AS (
  SELECT diagram_id, key, value->>'fromId' AS from_id,
    value->>'toId' AS to_id, value->'props'->>'terminal' AS terminal
  FROM rec
  WHERE jsonb_typeof(value) = 'object'
    AND value->>'typeName' = 'binding'
    AND value->>'type' = 'arrow'
),
goal_arrow AS (
  SELECT bd.diagram_id, bd.from_id AS key
  FROM binding bd
  JOIN box b ON b.diagram_id = bd.diagram_id AND b.key = bd.to_id
  WHERE b.value->>'type' = 'cvm-learning-goal'
    AND bd.terminal IN ('start', 'end')
  GROUP BY bd.diagram_id, bd.from_id
  HAVING count(DISTINCT bd.terminal) = 2
),
dropped AS (
  SELECT diagram_id, key FROM box
  UNION
  SELECT diagram_id, key FROM goal_arrow
),
landing (diagram_id, key, parent_id, dx, dy, hops) AS (
  SELECT b.diagram_id, b.key, b.value->>'parentId',
    COALESCE((b.value->>'x')::double precision, 0),
    COALESCE((b.value->>'y')::double precision, 0), 0
  FROM box b
  UNION ALL
  SELECT l.diagram_id, l.key, p.value->>'parentId',
    l.dx + COALESCE((p.value->>'x')::double precision, 0),
    l.dy + COALESCE((p.value->>'y')::double precision, 0), l.hops + 1
  FROM landing l
  JOIN box p ON p.diagram_id = l.diagram_id AND p.key = l.parent_id
  WHERE l.hops < 16
),
landed AS (
  SELECT l.diagram_id, l.key, l.parent_id, l.dx, l.dy
  FROM landing l
  WHERE NOT EXISTS (
    SELECT 1 FROM box p WHERE p.diagram_id = l.diagram_id AND p.key = l.parent_id
  )
),
kept AS (
  SELECT r.diagram_id, r.key,
    CASE
      WHEN r.value->>'typeName' = 'document'
        AND jsonb_typeof(r.value->'meta') = 'object'
        THEN jsonb_set(
          r.value, '{meta}',
          (r.value->'meta') - 'trayDeletion' - 'lessonChanges' - 'sectionColours'
        )
      WHEN r.value->>'typeName' = 'shape' AND up.key IS NOT NULL
        THEN r.value || jsonb_build_object(
          'parentId', up.parent_id,
          'x', COALESCE((r.value->>'x')::double precision, 0) + up.dx,
          'y', COALESCE((r.value->>'y')::double precision, 0) + up.dy
        )
      WHEN bd.key IS NOT NULL AND to_box.lineage_key IS NOT NULL
        THEN jsonb_set(r.value, '{toId}', to_jsonb(to_box.lineage_key))
      ELSE r.value
    END AS value
  FROM rec r
  LEFT JOIN landed up
    ON up.diagram_id = r.diagram_id AND up.key = r.value->>'parentId'
  LEFT JOIN binding bd ON bd.diagram_id = r.diagram_id AND bd.key = r.key
  LEFT JOIN box_id to_box
    ON to_box.diagram_id = r.diagram_id AND to_box.key = bd.to_id
  WHERE NOT EXISTS (
      SELECT 1 FROM dropped x WHERE x.diagram_id = r.diagram_id AND x.key = r.key
    )
    AND NOT EXISTS (
      SELECT 1 FROM dropped x
      WHERE x.diagram_id = r.diagram_id AND bd.key IS NOT NULL AND x.key = bd.from_id
    )
),
changed AS (
  SELECT diagram_id FROM dropped
  UNION
  SELECT diagram_id FROM rec
  WHERE jsonb_typeof(value) = 'object'
    AND value->>'typeName' = 'document'
    AND jsonb_typeof(value->'meta') = 'object'
    AND (value->'meta') ?| ARRAY['trayDeletion', 'lessonChanges', 'sectionColours']
),
scribbles AS (
  SELECT c.diagram_id,
    COALESCE(
      (SELECT jsonb_object_agg(k.key, k.value) FROM kept k WHERE k.diagram_id = c.diagram_id),
      '{}'::jsonb
    ) AS store
  FROM changed c
)
UPDATE "course-video-manager_planning_diagram" d
SET "document" = jsonb_set(d."document", '{store}', s.store),
  "rev" = d."rev" + 1,
  "updated_at" = CURRENT_TIMESTAMP
FROM scribbles s
WHERE d."id" = s.diagram_id;
