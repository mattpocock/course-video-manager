-- The Course Role (personal-wiki#951): what a Course's filming is for, read by
-- `cvm footage stats`. Additive: a nullable column, so the code already serving
-- never sees it. Every existing Course stays NULL (unclassified); the author
-- sets each role afterwards with `cvm course update --role`. Idempotent: a
-- second run changes nothing.
ALTER TABLE "course-video-manager_course" ADD COLUMN IF NOT EXISTS "role" text;--> statement-breakpoint
ALTER TABLE "course-video-manager_course" DROP CONSTRAINT IF EXISTS "course_role_valid";--> statement-breakpoint
ALTER TABLE "course-video-manager_course" ADD CONSTRAINT "course_role_valid" CHECK ("course-video-manager_course"."role" IN ('revenue', 'audience', 'internal'));
