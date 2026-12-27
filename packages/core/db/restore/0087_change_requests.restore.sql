DROP TABLE IF EXISTS "course-video-manager_change_request";
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT IF EXISTS "edit_entity_kind_valid";
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_entity_kind_valid" CHECK ("course-video-manager_edit"."entity_kind" IN ('section', 'lesson', 'video', 'clip', 'chapter', 'learning-goal', 'clip-mockup', 'overlay', 'clip-web-link', 'posting-queue-entry', 'commit', 'course-member', 'course', 'pitch', 'diagram', 'diagram-component', 'thumbnail', 'clip-mockup-comment', 'video-file', 'learning-goal-dependency', 'planning-diagram', 'placement', 'branch', 'branch-editor', 'conflict')) NOT VALID;
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT IF EXISTS "edit_action_valid";
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_action_valid" CHECK ("course-video-manager_edit"."action" IN ('create', 'update', 'move', 'archive', 'restore', 'delete', 'commit', 'revert', 'publish', 'grant', 'revoke', 'resolve')) NOT VALID;
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1797448946443;
