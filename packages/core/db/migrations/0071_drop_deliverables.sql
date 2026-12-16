-- Deliverables are gone (#3017, ADR 0067): the calendar page went first
-- (#3015), and nothing reads these tables any more. A contract migration:
-- it drops the two link tables, then the Deliverable table. The restore SQL
-- in the PR recreates all three empty; their rows come back from the backup
-- the production deploy takes before it migrates.
DROP TABLE "course-video-manager_deliverable_pitch";--> statement-breakpoint
DROP TABLE "course-video-manager_deliverable_course";--> statement-breakpoint
DROP TABLE "course-video-manager_deliverable";
