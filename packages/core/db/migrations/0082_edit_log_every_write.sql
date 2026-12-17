-- The Edit Log covers every write (#3008, spec #3003): Course-level writes,
-- Pitches, Diagrams and Diagram Components, Thumbnails, Clip Mockup Comments,
-- Video Files, Learning Goal Dependencies, the Planning Diagram and its
-- Placements now each record an Edit, so the Edit Log's entity kinds gain
-- ten more.
-- Additive only: the check is widened, never narrowed, so every existing Edit
-- still passes it. No table, column or row changes.
--
-- Restore SQL is in the PR (and run by migrations-edit-log-every-write.test.ts).
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT IF EXISTS "edit_entity_kind_valid";--> statement-breakpoint
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_entity_kind_valid" CHECK ("course-video-manager_edit"."entity_kind" IN ('section', 'lesson', 'video', 'clip', 'chapter', 'learning-goal', 'clip-mockup', 'overlay', 'clip-web-link', 'posting-queue-entry', 'commit', 'course-member', 'course', 'pitch', 'diagram', 'diagram-component', 'thumbnail', 'clip-mockup-comment', 'video-file', 'learning-goal-dependency', 'planning-diagram', 'placement'));
