-- The Diagram Layout (#3027, spec #3022, decision mattpocock/personal-wiki#1235):
-- each Course's stored Planning Diagram document keeps only its notes,
-- rectangles, drawings and free arrows. Goal and Lesson boxes are drawn from
-- the Diagram Layout's rows (0076), keyed by Lineage, arrows between two
-- goals from the Learning Goal Dependencies, and a hand-bent goal arrow's
-- bend from a layout row keyed by the two goals' Lineages, kept while the
-- dependency is missing.
--
-- Rewrites stored data and renames a table (migration — Matt merges). Like
-- 0064, code from before this migration reads a name that no longer exists,
-- so the local app and the Sidecar must pull and restart. Reversible: the
-- restore SQL in the PR (run verbatim by migrations-diagram-layout.test.ts)
-- puts every document, goal position and table name back.
--
-- 1. Two legacy columns on each document row, never read by the app:
--      legacy_document  the document as it was, copied before anything else
--      legacy_layout    { goal Lineage: { x, y } } of each goal row step 6
--                       turns relative, as it was before
-- 2. planning_placement becomes diagram_layout, with its keys and checks.
--    A bend row has kind 'bend', the prerequisite goal's Lineage in
--    lineage_id, the dependent's in dependent_lineage_id ('' on every other
--    row), and the arrow's kind, bend and elbowMidPoint in look.
-- 3. A layout write is recorded in the Edit Log as kind 'diagram-layout'.
--    The Edit Log is append-only (0074), so an Edit recorded before this as
--    'placement' stays as it is: the kinds check accepts it, and the app
--    reads it as 'diagram-layout'.
-- 4. A row for any goal or Lesson box that still lacks one (0076 ran the
--    same backfill; boxes drawn since then wrote their own). A goal box
--    inside a Lesson box keeps its spot relative to that box. In a document
--    marked goalBoxesOnPage (#3125) every goal box is on the page at its
--    canvas spot, so the goal's Lesson box's spot is taken off, as the canvas
--    did when it adopted one.
-- 5. The same for Section colours still only in the document's meta.
-- 6. Only in a document not marked goalBoxesOnPage: a goal box on the page
--    whose goal (the main Draft's live goal of that Lineage, else a Branch's)
--    belongs to a Lesson with a box: its row becomes relative to the Lesson's
--    box, as the canvas did on loading such a document. A marked document's
--    rows are relative already.
-- 7. Each arrow with both ends bound to goal boxes that isn't straight (arc,
--    bend 0, elbowMidPoint 0.5) gets a bend row.
-- 8. The document is rewritten to its notes and drawings, and its Rev bumped
--    so an open tab reloads:
--      dropped   every goal and Lesson box; every arrow with both ends bound
--                to goal boxes, and its bindings; meta.trayDeletion,
--                meta.lessonChanges, meta.sectionColours and
--                meta.goalBoxesOnPage
--      moved     a shape inside a dropped box goes onto the box's parent,
--                where it was on screen
--      renamed   a free arrow's binding to a box points at the box's
--                Lineage-keyed shape id (`shape:goal-<Lineage>`,
--                `shape:lesson-<Lineage>`), so it binds wherever the box is
--                drawn
-- Idempotent: each step checks the catalog or its own marks first, so a
-- second run changes nothing.
ALTER TABLE "course-video-manager_planning_diagram" ADD COLUMN IF NOT EXISTS "legacy_document" jsonb;--> statement-breakpoint
ALTER TABLE "course-video-manager_planning_diagram" ADD COLUMN IF NOT EXISTS "legacy_layout" jsonb;--> statement-breakpoint
UPDATE "course-video-manager_planning_diagram"
SET "legacy_document" = "document"
WHERE "legacy_document" IS NULL;--> statement-breakpoint
DO $$
DECLARE
  fkey text;
  pkey text;
BEGIN
  IF to_regclass('public."course-video-manager_planning_placement"') IS NOT NULL THEN
    ALTER TABLE "course-video-manager_planning_placement" RENAME TO "course-video-manager_diagram_layout";
  END IF;
  ALTER TABLE "course-video-manager_diagram_layout" ADD COLUMN IF NOT EXISTS "dependent_lineage_id" varchar(255) DEFAULT '' NOT NULL;
  ALTER TABLE "course-video-manager_diagram_layout" ADD COLUMN IF NOT EXISTS "look" jsonb;

  SELECT conname INTO fkey FROM pg_constraint
  WHERE conrelid = 'public."course-video-manager_diagram_layout"'::regclass AND contype = 'f';
  IF fkey IS DISTINCT FROM left('course-video-manager_diagram_layout_course_id_course-video-manager_course_id_fk', 63) THEN
    EXECUTE format('ALTER TABLE %I RENAME CONSTRAINT %I TO %I',
      'course-video-manager_diagram_layout', fkey,
      'course-video-manager_diagram_layout_course_id_course-video-manager_course_id_fk');
  END IF;

  SELECT conname INTO pkey FROM pg_constraint
  WHERE conrelid = 'public."course-video-manager_diagram_layout"'::regclass AND contype = 'p';
  IF pkey IS DISTINCT FROM left('course-video-manager_diagram_layout_course_id_kind_lineage_id_dependent_lineage_id_pk', 63) THEN
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', 'course-video-manager_diagram_layout', pkey);
    ALTER TABLE "course-video-manager_diagram_layout"
      ADD CONSTRAINT "course-video-manager_diagram_layout_course_id_kind_lineage_id_dependent_lineage_id_pk"
      PRIMARY KEY ("course_id", "kind", "lineage_id", "dependent_lineage_id");
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "course-video-manager_diagram_layout"
  DROP CONSTRAINT IF EXISTS "planning_placement_kind_valid",
  DROP CONSTRAINT IF EXISTS "planning_placement_box_has_geometry",
  DROP CONSTRAINT IF EXISTS "diagram_layout_kind_valid",
  DROP CONSTRAINT IF EXISTS "diagram_layout_box_has_geometry",
  DROP CONSTRAINT IF EXISTS "diagram_layout_bend_has_look";--> statement-breakpoint
ALTER TABLE "course-video-manager_diagram_layout" ADD CONSTRAINT "diagram_layout_kind_valid" CHECK ("course-video-manager_diagram_layout"."kind" IN ('goal', 'lesson', 'section', 'bend'));--> statement-breakpoint
ALTER TABLE "course-video-manager_diagram_layout" ADD CONSTRAINT "diagram_layout_box_has_geometry" CHECK ("course-video-manager_diagram_layout"."kind" IN ('section', 'bend') OR ("course-video-manager_diagram_layout"."x" IS NOT NULL AND "course-video-manager_diagram_layout"."y" IS NOT NULL AND "course-video-manager_diagram_layout"."w" IS NOT NULL AND "course-video-manager_diagram_layout"."h" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "course-video-manager_diagram_layout" ADD CONSTRAINT "diagram_layout_bend_has_look" CHECK (("course-video-manager_diagram_layout"."kind" = 'bend') = ("course-video-manager_diagram_layout"."look" IS NOT NULL AND "course-video-manager_diagram_layout"."dependent_lineage_id" <> ''));--> statement-breakpoint
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT IF EXISTS "edit_entity_kind_valid";--> statement-breakpoint
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_entity_kind_valid" CHECK ("course-video-manager_edit"."entity_kind" IN ('section', 'lesson', 'video', 'clip', 'chapter', 'learning-goal', 'clip-mockup', 'overlay', 'clip-web-link', 'posting-queue-entry', 'commit', 'course-member', 'course', 'pitch', 'diagram', 'diagram-component', 'thumbnail', 'clip-mockup-comment', 'video-file', 'learning-goal-dependency', 'planning-diagram', 'diagram-layout', 'branch', 'branch-editor', 'conflict', 'change-request', 'placement'));--> statement-breakpoint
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
  SELECT b."course_id", b.key AS shape_id, b.value->'props'->>'lessonId' AS lesson_id,
    b.value->>'x' AS x, b.value->>'y' AS y,
    b.value->'props'->>'w' AS w, b.value->'props'->>'h' AS h
  FROM rec b
  WHERE b.value->>'typeName' = 'shape'
    AND b.value->>'type' = 'cvm-lesson'
    AND b.value->>'parentId' LIKE 'page:%'
    AND jsonb_typeof(b.value->'x') = 'number'
    AND jsonb_typeof(b.value->'y') = 'number'
    AND jsonb_typeof(b.value->'props'->'w') = 'number'
    AND jsonb_typeof(b.value->'props'->'h') = 'number'
)
INSERT INTO "course-video-manager_diagram_layout" ("course_id", "kind", "lineage_id", "x", "y", "w", "h")
SELECT DISTINCT ON (b."course_id", l."lineage_id")
  b."course_id", 'lesson', l."lineage_id", b.x::double precision,
  b.y::double precision, b.w::double precision, b.h::double precision
FROM box b
JOIN "course-video-manager_lesson" l ON l."id" = b.lesson_id
JOIN "course-video-manager_section" s ON s."id" = l."section_id"
JOIN "course-video-manager_commit" c ON c."id" = s."commit_id"
WHERE c."course_id" = b."course_id"
ORDER BY b."course_id", l."lineage_id", l."archived", b.shape_id
ON CONFLICT ("course_id", "kind", "lineage_id", "dependent_lineage_id") DO NOTHING;--> statement-breakpoint
WITH rec AS (
  SELECT d."course_id", COALESCE(d."legacy_document"->'store'->'document:document'->'meta'->'goalBoxesOnPage' = 'true'::jsonb, false) AS marked, r.key, r.value
  FROM "course-video-manager_planning_diagram" d
  CROSS JOIN LATERAL jsonb_each(
    CASE WHEN jsonb_typeof(d."document"->'store') = 'object'
      THEN d."document"->'store' ELSE '{}'::jsonb END
  ) r
  WHERE jsonb_typeof(r.value) = 'object'
),
box AS (
  SELECT b."course_id", b.marked, b.key AS shape_id,
    b.value->>'parentId' LIKE 'page:%' AS on_page,
    b.value->'props'->>'goalId' AS goal_id,
    (b.value->>'x')::double precision AS x, (b.value->>'y')::double precision AS y,
    (b.value->'props'->>'w')::double precision AS w,
    (b.value->'props'->>'h')::double precision AS h
  FROM rec b
  WHERE b.value->>'typeName' = 'shape'
    AND b.value->>'type' = 'cvm-learning-goal'
    AND (
      b.value->>'parentId' LIKE 'page:%'
      OR EXISTS (
        SELECT 1 FROM rec p
        WHERE p."course_id" = b."course_id"
          AND p.key = b.value->>'parentId'
          AND p.value->>'type' = 'cvm-lesson'
          AND p.value->>'parentId' LIKE 'page:%'
      )
    )
    AND jsonb_typeof(b.value->'x') = 'number'
    AND jsonb_typeof(b.value->'y') = 'number'
    AND jsonb_typeof(b.value->'props'->'w') = 'number'
    AND jsonb_typeof(b.value->'props'->'h') = 'number'
),
live AS (
  SELECT DISTINCT ON (c."course_id", g."lineage_id")
    c."course_id", g."lineage_id", l."lineage_id" AS lesson_lineage_id
  FROM "course-video-manager_learning_goal" g
  JOIN "course-video-manager_commit" c ON c."id" = g."commit_id" AND c."state" = 'draft'
  LEFT JOIN "course-video-manager_lesson" l ON l."id" = g."lesson_id"
  WHERE NOT g."archived"
  ORDER BY c."course_id", g."lineage_id", (c."branch_id" IS NOT NULL), g."id"
)
INSERT INTO "course-video-manager_diagram_layout" ("course_id", "kind", "lineage_id", "x", "y", "w", "h")
SELECT DISTINCT ON (b."course_id", g."lineage_id")
  b."course_id", 'goal', g."lineage_id",
  b.x - CASE WHEN b.marked AND b.on_page THEN COALESCE(lp."x", 0) ELSE 0 END,
  b.y - CASE WHEN b.marked AND b.on_page THEN COALESCE(lp."y", 0) ELSE 0 END,
  b.w, b.h
FROM box b
JOIN "course-video-manager_learning_goal" g ON g."id" = b.goal_id
JOIN "course-video-manager_commit" c ON c."id" = g."commit_id" AND c."course_id" = b."course_id"
LEFT JOIN live ON live."course_id" = b."course_id" AND live."lineage_id" = g."lineage_id"
LEFT JOIN "course-video-manager_diagram_layout" lp
  ON lp."course_id" = b."course_id" AND lp."kind" = 'lesson'
  AND lp."lineage_id" = live.lesson_lineage_id
ORDER BY b."course_id", g."lineage_id", g."archived", b.shape_id
ON CONFLICT ("course_id", "kind", "lineage_id", "dependent_lineage_id") DO NOTHING;--> statement-breakpoint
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
INSERT INTO "course-video-manager_diagram_layout" ("course_id", "kind", "lineage_id", "colour")
SELECT DISTINCT ON (k."course_id", s."lineage_id")
  k."course_id", 'section', s."lineage_id", k.colour
FROM colour k
JOIN "course-video-manager_section" s ON s."id" = k.section_id
JOIN "course-video-manager_commit" c ON c."id" = s."commit_id"
WHERE c."course_id" = k."course_id"
ORDER BY k."course_id", s."lineage_id", (s."archived_at" IS NOT NULL), k.section_id
ON CONFLICT ("course_id", "kind", "lineage_id", "dependent_lineage_id") DO NOTHING;--> statement-breakpoint
WITH page_goal AS (
  SELECT d."id" AS diagram_id, d."course_id", r.value->'props'->>'goalId' AS goal_id
  FROM "course-video-manager_planning_diagram" d
  CROSS JOIN LATERAL jsonb_each(
    CASE WHEN jsonb_typeof(d."document"->'store') = 'object'
      THEN d."document"->'store' ELSE '{}'::jsonb END
  ) r
  WHERE NOT COALESCE(d."legacy_document"->'store'->'document:document'->'meta'->'goalBoxesOnPage' = 'true'::jsonb, false)
    AND jsonb_typeof(r.value) = 'object'
    AND r.value->>'typeName' = 'shape'
    AND r.value->>'type' = 'cvm-learning-goal'
    AND r.value->>'parentId' LIKE 'page:%'
),
live AS (
  SELECT DISTINCT ON (c."course_id", g."lineage_id")
    c."course_id", g."lineage_id", l."lineage_id" AS lesson_lineage_id
  FROM "course-video-manager_learning_goal" g
  JOIN "course-video-manager_commit" c ON c."id" = g."commit_id" AND c."state" = 'draft'
  LEFT JOIN "course-video-manager_lesson" l ON l."id" = g."lesson_id"
  WHERE NOT g."archived"
  ORDER BY c."course_id", g."lineage_id", (c."branch_id" IS NOT NULL), g."id"
),
moving AS (
  SELECT DISTINCT ON (pg."course_id", live."lineage_id")
    pg.diagram_id, pg."course_id", live."lineage_id",
    gp."x" AS goal_x, gp."y" AS goal_y, lp."x" AS lesson_x, lp."y" AS lesson_y
  FROM page_goal pg
  JOIN "course-video-manager_learning_goal" named ON named."id" = pg.goal_id
  JOIN "course-video-manager_commit" nc ON nc."id" = named."commit_id" AND nc."course_id" = pg."course_id"
  JOIN live ON live."course_id" = pg."course_id" AND live."lineage_id" = named."lineage_id"
  JOIN "course-video-manager_diagram_layout" lp
    ON lp."course_id" = pg."course_id" AND lp."kind" = 'lesson' AND lp."lineage_id" = live.lesson_lineage_id
  JOIN "course-video-manager_diagram_layout" gp
    ON gp."course_id" = pg."course_id" AND gp."kind" = 'goal' AND gp."lineage_id" = live."lineage_id"
  JOIN "course-video-manager_planning_diagram" d ON d."id" = pg.diagram_id
  WHERE NOT (COALESCE(d."legacy_layout", '{}'::jsonb) ? live."lineage_id")
  ORDER BY pg."course_id", live."lineage_id"
),
kept_copy AS (
  UPDATE "course-video-manager_planning_diagram" d
  SET "legacy_layout" = COALESCE(d."legacy_layout", '{}'::jsonb) || m.originals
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
UPDATE "course-video-manager_diagram_layout" p
SET "x" = m.goal_x - m.lesson_x, "y" = m.goal_y - m.lesson_y,
  "updated_at" = CURRENT_TIMESTAMP
FROM moving m
WHERE p."course_id" = m."course_id" AND p."kind" = 'goal'
  AND p."lineage_id" = m."lineage_id";--> statement-breakpoint
WITH rec AS (
  SELECT d."course_id", r.key, r.value
  FROM "course-video-manager_planning_diagram" d
  CROSS JOIN LATERAL jsonb_each(
    CASE WHEN jsonb_typeof(d."document"->'store') = 'object'
      THEN d."document"->'store' ELSE '{}'::jsonb END
  ) r
  WHERE jsonb_typeof(r.value) = 'object'
),
goal_box AS (
  SELECT b."course_id", b.key, g."lineage_id"
  FROM rec b
  JOIN "course-video-manager_learning_goal" g ON g."id" = b.value->'props'->>'goalId'
  JOIN "course-video-manager_commit" c ON c."id" = g."commit_id" AND c."course_id" = b."course_id"
  WHERE b.value->>'typeName' = 'shape' AND b.value->>'type' = 'cvm-learning-goal'
),
ends AS (
  SELECT bd."course_id", bd.value->>'fromId' AS arrow_id,
    max(gb."lineage_id") FILTER (WHERE bd.value->'props'->>'terminal' = 'start') AS prerequisite,
    max(gb."lineage_id") FILTER (WHERE bd.value->'props'->>'terminal' = 'end') AS dependent
  FROM rec bd
  JOIN goal_box gb ON gb."course_id" = bd."course_id" AND gb.key = bd.value->>'toId'
  WHERE bd.value->>'typeName' = 'binding' AND bd.value->>'type' = 'arrow'
  GROUP BY bd."course_id", bd.value->>'fromId'
),
look AS (
  SELECT e."course_id", e.prerequisite, e.dependent, e.arrow_id,
    jsonb_build_object(
      'kind', COALESCE(a.value->'props'->>'kind', 'arc'),
      'bend', COALESCE((a.value->'props'->>'bend')::double precision, 0),
      'elbowMidPoint', COALESCE((a.value->'props'->>'elbowMidPoint')::double precision, 0.5)
    ) AS look
  FROM ends e
  JOIN rec a ON a."course_id" = e."course_id" AND a.key = e.arrow_id
  WHERE a.value->>'typeName' = 'shape' AND a.value->>'type' = 'arrow'
    AND e.prerequisite IS NOT NULL AND e.dependent IS NOT NULL
    AND e.prerequisite <> e.dependent
    AND COALESCE(a.value->'props'->>'kind', 'arc') IN ('arc', 'elbow')
    AND (jsonb_typeof(a.value->'props'->'bend') IS NULL OR jsonb_typeof(a.value->'props'->'bend') = 'number')
    AND (jsonb_typeof(a.value->'props'->'elbowMidPoint') IS NULL OR jsonb_typeof(a.value->'props'->'elbowMidPoint') = 'number')
)
INSERT INTO "course-video-manager_diagram_layout" ("course_id", "kind", "lineage_id", "dependent_lineage_id", "look")
SELECT DISTINCT ON ("course_id", prerequisite, dependent)
  "course_id", 'bend', prerequisite, dependent, look
FROM look
WHERE look <> '{"kind": "arc", "bend": 0, "elbowMidPoint": 0.5}'::jsonb
ORDER BY "course_id", prerequisite, dependent, arrow_id
ON CONFLICT ("course_id", "kind", "lineage_id", "dependent_lineage_id") DO NOTHING;--> statement-breakpoint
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
          (r.value->'meta') - 'trayDeletion' - 'lessonChanges' - 'sectionColours' - 'goalBoxesOnPage'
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
    AND (value->'meta') ?| ARRAY['trayDeletion', 'lessonChanges', 'sectionColours', 'goalBoxesOnPage']
),
kept_store AS (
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
FROM kept_store s
WHERE d."id" = s.diagram_id;
