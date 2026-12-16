-- Commits record the User who made them (#3005, spec #3003). Additive only:
-- a nullable column and a flag with a default, so a writer from before this
-- migration still makes a Commit (with no User, until it updates).
--
--   made_by_id          the User who made the Commit: set by Commit, Revert
--                       and the Publish path from the Acting User. NULL on the
--                       Draft, which nobody makes.
--   made_by_backfilled  true when made_by_id was filled in by this migration,
--                       not recorded when the Commit was made.
--
-- Backfill, from a migration constant (never from a secret): every existing
-- Commit (every row that is not a Draft) is Matt's (`user_matt`), marked
-- backfilled. A check refuses a backfilled row with no User. Idempotent: a
-- second run changes nothing.
--
-- Restore SQL is in the PR (and run by migrations-commit-made-by.test.ts):
-- dropping the two columns undoes all of it.
ALTER TABLE "course-video-manager_commit" ADD COLUMN IF NOT EXISTS "made_by_id" varchar(255);--> statement-breakpoint
ALTER TABLE "course-video-manager_commit" ADD COLUMN IF NOT EXISTS "made_by_backfilled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "course-video-manager_commit" DROP CONSTRAINT IF EXISTS "course-video-manager_commit_made_by_id_course-video-manager_user_id_fk";--> statement-breakpoint
ALTER TABLE "course-video-manager_commit" ADD CONSTRAINT "course-video-manager_commit_made_by_id_course-video-manager_user_id_fk" FOREIGN KEY ("made_by_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course-video-manager_commit" DROP CONSTRAINT IF EXISTS "commit_backfilled_has_maker";--> statement-breakpoint
ALTER TABLE "course-video-manager_commit" ADD CONSTRAINT "commit_backfilled_has_maker" CHECK (NOT "course-video-manager_commit"."made_by_backfilled" OR "course-video-manager_commit"."made_by_id" IS NOT NULL);--> statement-breakpoint
UPDATE "course-video-manager_commit"
SET "made_by_id" = 'user_matt', "made_by_backfilled" = true
WHERE "state" <> 'draft' AND "made_by_id" IS NULL;
