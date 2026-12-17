-- Active Time spans name the Branch the page was on and the User who spent
-- them (#3039, spec #3022). The Branch is its row id, so its name outlives
-- the Branch's Draft (a Branch row is never deleted). Additive: two nullable
-- columns and their foreign keys, no backfill, so every older span keeps
-- NULL for both and reads as "unknown". Idempotent: a second run changes
-- nothing. Restore SQL is in the PR, and
-- migrations-active-time-branch-user.test.ts runs it verbatim.
ALTER TABLE "course-video-manager_active_time_span" ADD COLUMN IF NOT EXISTS "branch_id" varchar(255);--> statement-breakpoint
ALTER TABLE "course-video-manager_active_time_span" ADD COLUMN IF NOT EXISTS "user_id" varchar(255);--> statement-breakpoint
ALTER TABLE "course-video-manager_active_time_span" DROP CONSTRAINT IF EXISTS "active_time_span_branch_fk";--> statement-breakpoint
ALTER TABLE "course-video-manager_active_time_span" ADD CONSTRAINT "active_time_span_branch_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."course-video-manager_branch"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course-video-manager_active_time_span" DROP CONSTRAINT IF EXISTS "active_time_span_user_fk";--> statement-breakpoint
ALTER TABLE "course-video-manager_active_time_span" ADD CONSTRAINT "active_time_span_user_fk" FOREIGN KEY ("user_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE set null ON UPDATE no action;
