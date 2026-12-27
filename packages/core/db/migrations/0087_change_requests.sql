-- Change Requests (#3035, spec #3022): a Branch reaches main only through
-- one. Any Member opens one for a Branch, its author closes it unmerged, and
-- anyone with Can Merge merges it: a merge Commit on main with two parents,
-- the Branch closed as merged and its Draft deleted. At most one is open per
-- Branch.
-- The Edit Log's checks widen by one entity kind ('change-request') and two
-- actions ('merge', 'close'), so opening, closing and merging are recorded.
-- Additive only: a new table, and two checks widened, never narrowed, so
-- every existing row and Edit still passes. Idempotent: a second run changes
-- nothing. Restore SQL is in the PR, and migrations-change-requests.test.ts
-- runs it verbatim.
CREATE TABLE IF NOT EXISTS "course-video-manager_change_request" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"course_id" varchar(255) NOT NULL,
	"branch_id" varchar(255) NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"author_id" varchar(255) NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"merge_commit_id" varchar(255),
	"merged_by_id" varchar(255),
	"created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "change_request_course_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course-video-manager_course"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "change_request_branch_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."course-video-manager_branch"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "change_request_author_fk" FOREIGN KEY ("author_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "change_request_merge_commit_fk" FOREIGN KEY ("merge_commit_id") REFERENCES "public"."course-video-manager_commit"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "change_request_merged_by_fk" FOREIGN KEY ("merged_by_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "change_request_state_valid" CHECK ("course-video-manager_change_request"."state" IN ('open', 'merged', 'closed')),
	CONSTRAINT "change_request_closed_when_not_open" CHECK (("course-video-manager_change_request"."state" = 'open') = ("course-video-manager_change_request"."closed_at" IS NULL))
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "change_request_open_branch_uniq" ON "course-video-manager_change_request" USING btree ("branch_id") WHERE "course-video-manager_change_request"."state" = 'open';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "change_request_course_id_idx" ON "course-video-manager_change_request" USING btree ("course_id");--> statement-breakpoint
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT IF EXISTS "edit_entity_kind_valid";--> statement-breakpoint
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_entity_kind_valid" CHECK ("course-video-manager_edit"."entity_kind" IN ('section', 'lesson', 'video', 'clip', 'chapter', 'learning-goal', 'clip-mockup', 'overlay', 'clip-web-link', 'posting-queue-entry', 'commit', 'course-member', 'course', 'pitch', 'diagram', 'diagram-component', 'thumbnail', 'clip-mockup-comment', 'video-file', 'learning-goal-dependency', 'planning-diagram', 'placement', 'branch', 'branch-editor', 'conflict', 'change-request'));--> statement-breakpoint
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT IF EXISTS "edit_action_valid";--> statement-breakpoint
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_action_valid" CHECK ("course-video-manager_edit"."action" IN ('create', 'update', 'move', 'archive', 'restore', 'delete', 'commit', 'revert', 'publish', 'grant', 'revoke', 'resolve', 'merge', 'close'));
