-- Active Time (#2940): the stretches Matt works in the CVM, each with its
-- Activity, read by `cvm active-time stats`. Additive: a new table nothing
-- reads yet, and a nullable column the code already serving never sees.
-- Nothing is backfilled: UI time counts from the day this ships. Idempotent:
-- a second run changes nothing.
ALTER TABLE "course-video-manager_recording_session" ADD COLUMN IF NOT EXISTS "stopped_at" timestamp with time zone;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "course-video-manager_active_time_span" (
	"id" uuid PRIMARY KEY NOT NULL,
	"activity" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "active_time_span_activity_valid" CHECK ("course-video-manager_active_time_span"."activity" IN ('filming', 'editing', 'animatic-review', 'planning', 'other')),
	CONSTRAINT "active_time_span_ends_after_start" CHECK ("course-video-manager_active_time_span"."ended_at" >= "course-video-manager_active_time_span"."started_at")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "active_time_span_started_at_idx" ON "course-video-manager_active_time_span" USING btree ("started_at");
