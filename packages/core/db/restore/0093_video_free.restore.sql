ALTER TABLE "course-video-manager_video" DROP COLUMN IF EXISTS "free";
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1798805141594;
