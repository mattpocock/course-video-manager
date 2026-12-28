-- main has no Draft (#3040, spec #3022, ADR 0069; decision
-- mattpocock/personal-wiki#1133). The contract step: `main` is its head
-- Commit, and moves only by merging a Change Request. This migration changes
-- existing data, so Matt merges it.
--
-- Every Course's Draft, today on `main`, moves onto a new Branch named
-- `draft`, owned by Matt (`user_matt`), with head and Merge Base at `main`'s
-- head (NULL for a Course with no Commit, whose `main` is then empty). Nothing
-- is copied or deleted: only the Draft row's `branch_id` changes, so every
-- Section, Lesson, Video, Clip and Learning Goal keeps its id and its Rev, and
-- open tabs and the ids agents hold keep working, now on the `draft` Branch.
--
-- A Draft with changes (decision #1133) becomes an open Branch. A Draft with
-- none is dropped from view but not from the database: its `draft` Branch is
-- closed (state `deleted`) with the Draft still on it, so no row, Active Time
-- span or Recording Session that hangs off it is lost, and the restore SQL can
-- put it back. "Changes" is the Draft's `has_changes` flag, which every write
-- through the Draft guard sets and every Commit clears. Two cases the flag
-- cannot answer count as changed: a Course with no Commit whose Draft holds
-- any Section or Learning Goal, and a Course whose head Commit predates the
-- flag (migration 0014, 2026-08-19), whose Draft may hold edits made before
-- it.
--
-- Each `draft` Branch's id is `draft-of-<the Draft's id>`, so the restore SQL
-- finds exactly the Branches this made. A Course that already has an open
-- Branch named `draft` gets `main-draft` instead.
--
-- Then `commit_on_branch` changes (DRAFT_BRANCH_TRIGGER_SQL in
-- packages/core/db/schema-branch-sql.ts, the same statement): a Draft inserted
-- with no Branch, by a CVM from before this migration, lands on a `draft`
-- Branch the same way, so `main` never gets a Draft back.
--
-- Idempotent: a second run finds no Draft on `main` and changes nothing.
-- Restore SQL is in packages/core/db/restore/0092_main_has_no_draft.restore.sql
-- and the PR, and migrations-main-has-no-draft.test.ts runs it verbatim.
INSERT INTO "course-video-manager_branch" ("id", "course_id", "name", "owner_id", "state", "head_commit_id", "merge_base_commit_id", "closed_at")
SELECT
  'draft-of-' || d."id",
  d."course_id",
  CASE
    WHEN EXISTS (
      SELECT 1 FROM "course-video-manager_branch" taken
      WHERE taken."course_id" = d."course_id" AND taken."name" = 'draft' AND taken."state" = 'open'
    ) THEN 'main-draft'
    ELSE 'draft'
  END,
  (SELECT u."id" FROM "course-video-manager_user" u WHERE u."id" = 'user_matt'),
  CASE WHEN changed."yes" THEN 'open' ELSE 'deleted' END,
  m."head_commit_id",
  m."head_commit_id",
  CASE WHEN changed."yes" THEN NULL ELSE now() END
FROM "course-video-manager_commit" d
JOIN "course-video-manager_branch" m ON m."id" = d."branch_id" AND m."name" = 'main'
CROSS JOIN LATERAL (
  SELECT d."has_changes" OR (
    m."head_commit_id" IS NULL AND (
      EXISTS (SELECT 1 FROM "course-video-manager_section" s WHERE s."commit_id" = d."id")
      OR EXISTS (SELECT 1 FROM "course-video-manager_learning_goal" g WHERE g."commit_id" = d."id")
    )
  ) OR EXISTS (
    SELECT 1 FROM "course-video-manager_commit" head
    WHERE head."id" = m."head_commit_id" AND head."created_at" < '2026-08-20T00:00:00Z'
  ) AS "yes"
) changed
WHERE d."state" = 'draft'
ON CONFLICT DO NOTHING;--> statement-breakpoint
UPDATE "course-video-manager_commit" d
SET "branch_id" = 'draft-of-' || d."id"
FROM "course-video-manager_branch" m
WHERE m."id" = d."branch_id" AND m."name" = 'main' AND d."state" = 'draft'
  AND EXISTS (
    SELECT 1 FROM "course-video-manager_branch" b WHERE b."id" = 'draft-of-' || d."id"
  );--> statement-breakpoint
CREATE OR REPLACE FUNCTION "course-video-manager_commit_on_branch"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NEW."branch_id" IS NULL THEN
		INSERT INTO "course-video-manager_branch" ("id", "course_id", "name")
		VALUES (gen_random_uuid()::text, NEW."course_id", 'main')
		ON CONFLICT ("course_id", "name") WHERE "state" = 'open' DO NOTHING;
		IF NEW."state" = 'draft' THEN
			INSERT INTO "course-video-manager_branch" ("id", "course_id", "name", "owner_id", "head_commit_id", "merge_base_commit_id")
			SELECT 'draft-of-' || NEW."id", m."course_id", 'draft',
				(SELECT u."id" FROM "course-video-manager_user" u WHERE u."id" = 'user_matt'),
				m."head_commit_id", m."head_commit_id"
			FROM "course-video-manager_branch" m
			WHERE m."course_id" = NEW."course_id" AND m."name" = 'main' AND m."state" = 'open'
			ON CONFLICT DO NOTHING;
			SELECT b."id" INTO NEW."branch_id"
			FROM "course-video-manager_branch" b
			WHERE b."id" = 'draft-of-' || NEW."id";
			IF NEW."branch_id" IS NULL THEN
				RAISE EXCEPTION 'main has no Draft, and Course % already has an open Branch named draft: insert the Draft with its Branch', NEW."course_id";
			END IF;
		ELSE
			SELECT b."id" INTO NEW."branch_id"
			FROM "course-video-manager_branch" b
			WHERE b."course_id" = NEW."course_id" AND b."name" = 'main' AND b."state" = 'open';
		END IF;
	END IF;
	RETURN NEW;
END;
$$;
