DROP INDEX "learning_goal_section_order_uniq";--> statement-breakpoint
ALTER TABLE "course-video-manager_learning_goal" ALTER COLUMN "section_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "course-video-manager_learning_goal" ADD COLUMN "course_version_id" varchar(255);--> statement-breakpoint
ALTER TABLE "course-video-manager_learning_goal" ADD COLUMN "lesson_id" varchar(255);--> statement-breakpoint
ALTER TABLE "course-video-manager_learning_goal" ADD CONSTRAINT "course-video-manager_learning_goal_course_version_id_course-video-manager_course_version_id_fk" FOREIGN KEY ("course_version_id") REFERENCES "public"."course-video-manager_course_version"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course-video-manager_learning_goal" ADD CONSTRAINT "course-video-manager_learning_goal_lesson_id_course-video-manager_lesson_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."course-video-manager_lesson"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Backfill (hand-written): each goal takes its Section's Course Version, and
-- goal order is renumbered 1..n across each Version in (Section order, goal
-- order), so one Version's goals keep the order they had Section by Section.
-- lesson_id stays NULL: every goal starts Lesson-less.
UPDATE "course-video-manager_learning_goal" AS goal
SET "course_version_id" = ranked."course_version_id", "order" = ranked."position"
FROM (
	SELECT g."id", s."course_version_id",
		row_number() OVER (
			PARTITION BY s."course_version_id"
			ORDER BY s."order", s."id", g."order", g."id"
		) AS "position"
	FROM "course-video-manager_learning_goal" g
	JOIN "course-video-manager_section" s ON s."id" = g."section_id"
) AS ranked
WHERE goal."id" = ranked."id";--> statement-breakpoint
CREATE INDEX "learning_goal_course_version_id_idx" ON "course-video-manager_learning_goal" USING btree ("course_version_id");--> statement-breakpoint
CREATE INDEX "learning_goal_lesson_id_idx" ON "course-video-manager_learning_goal" USING btree ("lesson_id");