CREATE TABLE "course-video-manager_learning_goal_dependency" (
	"dependent_id" varchar(255) NOT NULL,
	"prerequisite_id" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "course-video-manager_learning_goal_dependency_dependent_id_prerequisite_id_pk" PRIMARY KEY("dependent_id","prerequisite_id"),
	CONSTRAINT "learning_goal_dependency_not_self" CHECK ("course-video-manager_learning_goal_dependency"."dependent_id" <> "course-video-manager_learning_goal_dependency"."prerequisite_id")
);
--> statement-breakpoint
CREATE TABLE "course-video-manager_planning_diagram" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"course_id" varchar(255) NOT NULL,
	"document" jsonb NOT NULL,
	"rev" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "planning_diagram_course_id_uniq" UNIQUE("course_id")
);
--> statement-breakpoint
ALTER TABLE "course-video-manager_learning_goal_dependency" ADD CONSTRAINT "course-video-manager_learning_goal_dependency_dependent_id_course-video-manager_learning_goal_id_fk" FOREIGN KEY ("dependent_id") REFERENCES "public"."course-video-manager_learning_goal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course-video-manager_learning_goal_dependency" ADD CONSTRAINT "course-video-manager_learning_goal_dependency_prerequisite_id_course-video-manager_learning_goal_id_fk" FOREIGN KEY ("prerequisite_id") REFERENCES "public"."course-video-manager_learning_goal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course-video-manager_planning_diagram" ADD CONSTRAINT "course-video-manager_planning_diagram_course_id_course-video-manager_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course-video-manager_course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "learning_goal_dependency_prerequisite_id_idx" ON "course-video-manager_learning_goal_dependency" USING btree ("prerequisite_id");