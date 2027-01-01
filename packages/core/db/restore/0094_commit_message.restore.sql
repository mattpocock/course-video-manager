DROP TRIGGER IF EXISTS "commit_message_from_name" ON "course-video-manager_commit";
DROP FUNCTION IF EXISTS "course-video-manager_commit_message_from_name"();
ALTER TABLE "course-video-manager_commit" DROP COLUMN IF EXISTS "message";
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1798826863859;
