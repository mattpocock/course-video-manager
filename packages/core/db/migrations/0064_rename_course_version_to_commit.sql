-- The course version storage takes the Commit language (#2832, ADR 0059).
-- Every step is a rename or a value remap: no row is copied, dropped or
-- recreated. The one exception to ADR 0026's additive-only rule: code from
-- before this migration reads names that no longer exist, so the local app
-- and the Sidecar must pull and restart.
--
-- - the table `course_version` becomes `commit`, its lifecycle column
--   `commit_state` becomes `state`, and the stored value `pending` (a Publish
--   in progress) becomes `publishing`;
-- - the owner key `course_version_id` on Sections and Learning Goals becomes
--   `commit_id`;
-- - the previous-version pointers on Sections and Lessons become
--   `previous_commit_section_id` and `previous_commit_lesson_id`;
-- - the primary key, foreign keys and indexes follow, and the one-Publish-in-
--   progress partial unique index is rebuilt on `publishing`.
--
-- Each step checks the catalog first, so a rerun after a partial apply is a
-- no-op.
DO $$
DECLARE
  pkey text;
BEGIN
  IF to_regclass('public."course-video-manager_course_version"') IS NOT NULL THEN
    ALTER TABLE "course-video-manager_course_version" RENAME TO "course-video-manager_commit";
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'course-video-manager_commit' AND column_name = 'commit_state') THEN
    ALTER TABLE "course-video-manager_commit" RENAME COLUMN "commit_state" TO "state";
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'course-video-manager_section' AND column_name = 'course_version_id') THEN
    ALTER TABLE "course-video-manager_section" RENAME COLUMN "course_version_id" TO "commit_id";
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'course-video-manager_learning_goal' AND column_name = 'course_version_id') THEN
    ALTER TABLE "course-video-manager_learning_goal" RENAME COLUMN "course_version_id" TO "commit_id";
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'course-video-manager_section' AND column_name = 'previous_version_section_id') THEN
    ALTER TABLE "course-video-manager_section" RENAME COLUMN "previous_version_section_id" TO "previous_commit_section_id";
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'course-video-manager_lesson' AND column_name = 'previous_version_lesson_id') THEN
    ALTER TABLE "course-video-manager_lesson" RENAME COLUMN "previous_version_lesson_id" TO "previous_commit_lesson_id";
  END IF;

  SELECT conname INTO pkey FROM pg_constraint
  WHERE conrelid = 'public."course-video-manager_commit"'::regclass AND contype = 'p';
  IF pkey IS DISTINCT FROM 'course-video-manager_commit_pkey' THEN
    EXECUTE format('ALTER TABLE %I RENAME CONSTRAINT %I TO %I',
      'course-video-manager_commit', pkey, 'course-video-manager_commit_pkey');
  END IF;

  IF EXISTS (SELECT 1 FROM pg_constraint
             WHERE conname = 'course-video-manager_course_version_course_id_course-video-manager_course_id_fk') THEN
    ALTER TABLE "course-video-manager_commit"
      RENAME CONSTRAINT "course-video-manager_course_version_course_id_course-video-manager_course_id_fk"
      TO "course-video-manager_commit_course_id_course-video-manager_course_id_fk";
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint
             WHERE conname = 'course-video-manager_section_course_version_id_course-video-manager_course_version_id_fk') THEN
    ALTER TABLE "course-video-manager_section"
      RENAME CONSTRAINT "course-video-manager_section_course_version_id_course-video-manager_course_version_id_fk"
      TO "course-video-manager_section_commit_id_course-video-manager_commit_id_fk";
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint
             WHERE conname = 'course-video-manager_learning_goal_course_version_id_course-video-manager_course_version_id_fk') THEN
    ALTER TABLE "course-video-manager_learning_goal"
      RENAME CONSTRAINT "course-video-manager_learning_goal_course_version_id_course-video-manager_course_version_id_fk"
      TO "course-video-manager_learning_goal_commit_id_course-video-manager_commit_id_fk";
  END IF;
END $$;--> statement-breakpoint
ALTER INDEX IF EXISTS "course_version_course_id_idx" RENAME TO "commit_course_id_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "learning_goal_course_version_id_idx" RENAME TO "learning_goal_commit_id_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "course_version_one_pending_uniq";--> statement-breakpoint
UPDATE "course-video-manager_commit" SET "state" = 'publishing' WHERE "state" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "commit_one_publishing_uniq" ON "course-video-manager_commit" USING btree ("course_id") WHERE "course-video-manager_commit"."state" = 'publishing';
