-- Jobs record the User who started them (#3010, spec #3003). Additive only:
-- a nullable column and a flag with a default, so a writer from before this
-- migration still adds a Job (with no starter, until it updates).
--
--   started_by_id          the User who started the Job: the Acting User that
--                          enqueued it. The Sidecar runs the Job as this User.
--                          NULL on a row a writer from before this migration
--                          added: the Sidecar runs it as its own Acting User.
--   started_by_backfilled  true when started_by_id was filled in by this
--                          migration, not recorded when the Job was enqueued.
--
-- Backfill, from a migration constant (never from a secret): every existing
-- Job, whatever its status, is Matt's (`user_matt`), marked backfilled. A
-- check refuses a backfilled row with no User. Idempotent: a second run
-- changes nothing.
--
-- Restore SQL is in the PR (and run by migrations-job-started-by.test.ts):
-- dropping the two columns undoes all of it.
ALTER TABLE "course-video-manager_job" ADD COLUMN IF NOT EXISTS "started_by_id" varchar(255);--> statement-breakpoint
ALTER TABLE "course-video-manager_job" ADD COLUMN IF NOT EXISTS "started_by_backfilled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "course-video-manager_job" DROP CONSTRAINT IF EXISTS "course-video-manager_job_started_by_id_course-video-manager_user_id_fk";--> statement-breakpoint
ALTER TABLE "course-video-manager_job" ADD CONSTRAINT "course-video-manager_job_started_by_id_course-video-manager_user_id_fk" FOREIGN KEY ("started_by_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course-video-manager_job" DROP CONSTRAINT IF EXISTS "job_backfilled_has_starter";--> statement-breakpoint
ALTER TABLE "course-video-manager_job" ADD CONSTRAINT "job_backfilled_has_starter" CHECK (NOT "course-video-manager_job"."started_by_backfilled" OR "course-video-manager_job"."started_by_id" IS NOT NULL);--> statement-breakpoint
UPDATE "course-video-manager_job"
SET "started_by_id" = 'user_matt', "started_by_backfilled" = true
WHERE "started_by_id" IS NULL;
