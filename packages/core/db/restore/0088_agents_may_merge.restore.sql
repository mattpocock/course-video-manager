ALTER TABLE "course-video-manager_course" DROP COLUMN IF EXISTS "agents_may_merge";
ALTER TABLE "course-video-manager_edit" DROP COLUMN IF EXISTS "note";
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1797448947443;
