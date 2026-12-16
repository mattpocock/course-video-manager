-- A one-off repair of Lesson Dependencies that name a Lesson outside their own
-- Draft or Commit (#3019). Duplicate Course copied `dependencies` unchanged, so
-- a copy's Lessons named the source Course's Lessons; Commit and Revert did the
-- same across versions. #3021 fixes the copies from now on; this fixes the rows
-- they already wrote.
--
-- For each dependency of each Lesson in a Draft or Commit:
--   - it names a Lesson in ANOTHER Course: re-point it to the Lesson of the
--     same title in the dependent Lesson's own version;
--   - it names a Lesson in the same Course but another version: re-point it to
--     the Lesson of the same Lineage in the dependent Lesson's own version.
-- A match counts only when it is unambiguous: exactly one Lesson, a live one
-- winning over archived ones, and never the dependent Lesson itself. Any other
-- dependency (no match, ambiguous, already in its own version, or naming a
-- missing row) is left as it is. A re-pointed array keeps its order and drops a
-- repeat, as #3021's copy does.
--
-- Every array this changes is saved first, unchanged, in
-- lesson_dependency_repair_backup. Restore SQL (in the PR) writes them back:
--   UPDATE "course-video-manager_lesson" l SET "dependencies" = b."dependencies"
--   FROM "course-video-manager_lesson_dependency_repair_backup" b
--   WHERE l."id" = b."lesson_id";
-- The backup table is not in schema.ts; a later PR drops it.
CREATE TABLE "course-video-manager_lesson_dependency_repair_backup" (
  "lesson_id" varchar(255) PRIMARY KEY NOT NULL,
  "dependencies" text[]
);--> statement-breakpoint
WITH placed AS (
  SELECT l."id", l."lineage_id", l."title", l."archived", l."dependencies",
    s."commit_id" AS version_id, c."course_id"
  FROM "course-video-manager_lesson" l
  JOIN "course-video-manager_section" s ON s."id" = l."section_id"
  JOIN "course-video-manager_commit" c ON c."id" = s."commit_id"
),
dep AS (
  SELECT p."id" AS lesson_id, p.version_id, p."course_id", d.dep_id, d.n
  FROM placed p
  CROSS JOIN LATERAL unnest(p."dependencies") WITH ORDINALITY AS d(dep_id, n)
),
candidate AS (
  SELECT dep.lesson_id, dep.n, cand."id" AS cand_id,
    rank() OVER (PARTITION BY dep.lesson_id, dep.n ORDER BY cand."archived") AS standing
  FROM dep
  JOIN placed target ON target."id" = dep.dep_id
  JOIN placed cand ON cand.version_id = dep.version_id AND cand."id" <> dep.lesson_id
  WHERE (target."course_id" <> dep."course_id" AND cand."title" = target."title")
     OR (target."course_id" = dep."course_id" AND target.version_id <> dep.version_id
         AND cand."lineage_id" = target."lineage_id")
),
matched AS (
  SELECT lesson_id, n, min(cand_id) AS cand_id
  FROM candidate
  WHERE standing = 1
  GROUP BY lesson_id, n
  HAVING count(*) = 1
),
repointed AS (
  SELECT dep.lesson_id, COALESCE(matched.cand_id, dep.dep_id) AS new_id,
    min(dep.n) AS first_n, bool_or(matched.cand_id IS NOT NULL) AS moved
  FROM dep
  LEFT JOIN matched ON matched.lesson_id = dep.lesson_id AND matched.n = dep.n
  GROUP BY dep.lesson_id, COALESCE(matched.cand_id, dep.dep_id)
),
changed AS (
  SELECT lesson_id, array_agg(new_id ORDER BY first_n) AS dependencies
  FROM repointed
  GROUP BY lesson_id
  HAVING bool_or(moved)
),
saved AS (
  INSERT INTO "course-video-manager_lesson_dependency_repair_backup" ("lesson_id", "dependencies")
  SELECT l."id", l."dependencies"
  FROM "course-video-manager_lesson" l
  JOIN changed ON changed.lesson_id = l."id"
  RETURNING "lesson_id"
)
UPDATE "course-video-manager_lesson" l
SET "dependencies" = changed.dependencies
FROM changed
JOIN saved ON saved."lesson_id" = changed.lesson_id
WHERE l."id" = changed.lesson_id;
