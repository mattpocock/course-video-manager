-- Active Time (#2940): the stretches Matt works in the CVM, each with its
-- Activity and, where the page in focus named one, its Course and Video, read
-- by `cvm active-time stats`. Additive: a new table nothing reads yet, and a
-- nullable column the code already serving never sees. A span's Course and
-- Video are cleared, never cascaded, when that row goes, so no delete loses
-- Active Time. Nothing is backfilled: UI time counts from the day this ships.
-- Idempotent: a second run changes nothing.
ALTER TABLE "course-video-manager_recording_session" ADD COLUMN IF NOT EXISTS "stopped_at" timestamp with time zone;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "course-video-manager_active_time_span" (
	"id" uuid PRIMARY KEY NOT NULL,
	"activity" text NOT NULL,
	"course_id" varchar(255),
	"video_id" varchar(255),
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "active_time_span_activity_valid" CHECK ("course-video-manager_active_time_span"."activity" IN ('filming', 'diagramming', 'editing', 'animatic-review', 'planning', 'other')),
	CONSTRAINT "active_time_span_ends_after_start" CHECK ("course-video-manager_active_time_span"."ended_at" >= "course-video-manager_active_time_span"."started_at")
);--> statement-breakpoint
ALTER TABLE "course-video-manager_active_time_span" DROP CONSTRAINT IF EXISTS "course-video-manager_active_time_span_course_id_course-video-manager_course_id_fk";--> statement-breakpoint
ALTER TABLE "course-video-manager_active_time_span" ADD CONSTRAINT "course-video-manager_active_time_span_course_id_course-video-manager_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course-video-manager_course"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course-video-manager_active_time_span" DROP CONSTRAINT IF EXISTS "course-video-manager_active_time_span_video_id_course-video-manager_video_id_fk";--> statement-breakpoint
ALTER TABLE "course-video-manager_active_time_span" ADD CONSTRAINT "course-video-manager_active_time_span_video_id_course-video-manager_video_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."course-video-manager_video"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "active_time_span_started_at_idx" ON "course-video-manager_active_time_span" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "active_time_span_course_id_idx" ON "course-video-manager_active_time_span" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "active_time_span_video_id_idx" ON "course-video-manager_active_time_span" USING btree ("video_id");
