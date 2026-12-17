-- Branch writes record Edits (#3032, spec #3022; decision personal-wiki#1134):
-- creating and deleting a Branch, and adding or removing a Branch Editor,
-- each append an Edit naming who did it, so the Edit Log's entity kinds gain
-- `branch` and `branch-editor`.
-- Additive only: the check is widened, never narrowed, so every existing Edit
-- still passes it. No table, column or row changes. Idempotent.
--
-- Restore SQL is in the PR (and run by migrations-branch-edits.test.ts).
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT IF EXISTS "edit_entity_kind_valid";--> statement-breakpoint
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_entity_kind_valid" CHECK ("course-video-manager_edit"."entity_kind" IN ('section', 'lesson', 'video', 'clip', 'chapter', 'learning-goal', 'clip-mockup', 'overlay', 'clip-web-link', 'posting-queue-entry', 'commit', 'course-member', 'course', 'pitch', 'diagram', 'diagram-component', 'thumbnail', 'clip-mockup-comment', 'video-file', 'learning-goal-dependency', 'planning-diagram', 'placement', 'branch', 'branch-editor'));
