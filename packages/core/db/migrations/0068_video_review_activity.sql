-- A new Activity, video review: the video editor with Filming off (#2959,
-- spec #2944). The Animatic page is gone, so a span is no longer animatic
-- review, and the editor is no longer simply editing. This only widens the
-- CHECK: no span is rewritten, so 'animatic-review' and 'editing' stay on the
-- spans that already carry them. Restore SQL is in the PR.
ALTER TABLE "course-video-manager_active_time_span" DROP CONSTRAINT "active_time_span_activity_valid";--> statement-breakpoint
ALTER TABLE "course-video-manager_active_time_span" ADD CONSTRAINT "active_time_span_activity_valid" CHECK ("course-video-manager_active_time_span"."activity" IN ('filming', 'diagramming', 'editing', 'video-review', 'animatic-review', 'planning', 'other'));
