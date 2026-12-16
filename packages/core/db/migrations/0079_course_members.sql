-- Course Membership and Rights (#3009, spec #3003): a Person is a Member of a
-- Course and may hold Can Merge and Can Publish. Admins hold every Right
-- without a row, so nothing is backfilled: Matt is an Admin, and matt/legacy
-- acts as him.
-- Additive only: one new table, and the Edit Log's entity kinds gain
-- `course-member`, so a grant or a revoke is recorded. The check is widened,
-- never narrowed: every existing Edit still passes it.
--
-- Restore SQL is in the PR (and run by migrations-course-members.test.ts).
CREATE TABLE IF NOT EXISTS "course-video-manager_course_member" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"course_id" varchar(255) NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"can_merge" boolean DEFAULT false NOT NULL,
	"can_publish" boolean DEFAULT false NOT NULL,
	"granted_by_id" varchar(255) NOT NULL,
	"granted_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "course_member_course_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course-video-manager_course"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "course_member_user_fk" FOREIGN KEY ("user_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "course_member_granted_by_fk" FOREIGN KEY ("granted_by_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "course_member_course_user_uniq" ON "course-video-manager_course_member" USING btree ("course_id","user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "course_member_user_id_idx" ON "course-video-manager_course_member" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT IF EXISTS "edit_entity_kind_valid";--> statement-breakpoint
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_entity_kind_valid" CHECK ("course-video-manager_edit"."entity_kind" IN ('section', 'lesson', 'video', 'clip', 'chapter', 'learning-goal', 'clip-mockup', 'overlay', 'clip-web-link', 'posting-queue-entry', 'commit', 'course-member'));
