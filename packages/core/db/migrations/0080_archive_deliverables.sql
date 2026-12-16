-- Deliverables are gone from the app and the CLI (#3017, ADR 0067), but their
-- rows stay recoverable: the three tables are renamed to `..._archive`, not
-- dropped. The archive tables are not in schema.ts, so nothing reads them.
-- Each primary key is renamed with its table, so a future table can reuse the
-- old names. The foreign keys keep their names (they are per-table) and their
-- ON DELETE cascade, so an archived link behaves as it did before.
-- Restore SQL (in the PR) renames everything back.
ALTER TABLE "course-video-manager_deliverable" RENAME TO "course-video-manager_deliverable_archive";--> statement-breakpoint
ALTER TABLE "course-video-manager_deliverable_course" RENAME TO "course-video-manager_deliverable_course_archive";--> statement-breakpoint
ALTER TABLE "course-video-manager_deliverable_pitch" RENAME TO "course-video-manager_deliverable_pitch_archive";--> statement-breakpoint
ALTER TABLE "course-video-manager_deliverable_archive" RENAME CONSTRAINT "course-video-manager_deliverable_pkey" TO "course-video-manager_deliverable_archive_pkey";--> statement-breakpoint
ALTER TABLE "course-video-manager_deliverable_course_archive" RENAME CONSTRAINT "course-video-manager_deliverable_course_deliverable_id_course_i" TO "course-video-manager_deliverable_course_archive_pkey";--> statement-breakpoint
ALTER TABLE "course-video-manager_deliverable_pitch_archive" RENAME CONSTRAINT "course-video-manager_deliverable_pitch_deliverable_id_pitch_id_" TO "course-video-manager_deliverable_pitch_archive_pkey";
