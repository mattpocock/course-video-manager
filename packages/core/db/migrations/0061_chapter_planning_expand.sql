CREATE TABLE "course-video-manager_chapter_learning_goal" (
	"chapter_id" varchar(255) NOT NULL,
	"learning_goal_id" varchar(255) NOT NULL,
	CONSTRAINT "course-video-manager_chapter_learning_goal_chapter_id_learning_goal_id_pk" PRIMARY KEY("chapter_id","learning_goal_id")
);
--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup_comment" DROP CONSTRAINT "clip_mockup_comment_one_parent";--> statement-breakpoint
ALTER TABLE "course-video-manager_chapter" ADD COLUMN "rev" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup_comment" ADD COLUMN "chapter_id" varchar(255);--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup" ADD COLUMN "chapter_id" varchar(255);--> statement-breakpoint
ALTER TABLE "course-video-manager_video" ADD COLUMN "setup_instructions" text;--> statement-breakpoint
ALTER TABLE "course-video-manager_chapter_learning_goal" ADD CONSTRAINT "course-video-manager_chapter_learning_goal_chapter_id_course-video-manager_chapter_id_fk" FOREIGN KEY ("chapter_id") REFERENCES "public"."course-video-manager_chapter"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course-video-manager_chapter_learning_goal" ADD CONSTRAINT "course-video-manager_chapter_learning_goal_learning_goal_id_course-video-manager_learning_goal_id_fk" FOREIGN KEY ("learning_goal_id") REFERENCES "public"."course-video-manager_learning_goal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chapter_learning_goal_learning_goal_id_idx" ON "course-video-manager_chapter_learning_goal" USING btree ("learning_goal_id");--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup_comment" ADD CONSTRAINT "course-video-manager_clip_mockup_comment_chapter_id_course-video-manager_chapter_id_fk" FOREIGN KEY ("chapter_id") REFERENCES "public"."course-video-manager_chapter"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup" ADD CONSTRAINT "course-video-manager_clip_mockup_chapter_id_course-video-manager_chapter_id_fk" FOREIGN KEY ("chapter_id") REFERENCES "public"."course-video-manager_chapter"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clip_mockup_comment_chapter_id_idx" ON "course-video-manager_clip_mockup_comment" USING btree ("chapter_id");--> statement-breakpoint
CREATE INDEX "clip_mockup_chapter_id_idx" ON "course-video-manager_clip_mockup" USING btree ("chapter_id");--> statement-breakpoint
ALTER TABLE "course-video-manager_clip_mockup_comment" ADD CONSTRAINT "clip_mockup_comment_one_parent" CHECK (num_nonnulls("course-video-manager_clip_mockup_comment"."clip_mockup_id", "course-video-manager_clip_mockup_comment"."clip_mockup_chapter_id", "course-video-manager_clip_mockup_comment"."chapter_id") = 1);