-- Conflicts (#3034, spec #3022): an Update from main that can't merge
-- everything applies every clean change to the Branch's Draft and keeps
-- each overlap here, one row per Conflict, until the Branch's owner resolves
-- it. A Commit on the Branch is refused while any is unresolved; once all
-- are, that Commit is the merge Commit and fills in merge_commit_id.
-- The Edit Log's checks widen by one entity kind ('conflict') and one action
-- ('resolve'), so a resolution is recorded.
-- Additive only: a new table, and two checks widened, never narrowed, so
-- every existing row and Edit still passes. Idempotent: a second run changes
-- nothing. Restore SQL is in the PR, and migrations-conflicts.test.ts runs it
-- verbatim.
CREATE TABLE IF NOT EXISTS "course-video-manager_conflict" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"branch_id" varchar(255) NOT NULL,
	"rule" text NOT NULL,
	"entity_kind" text NOT NULL,
	"lineage_id" text NOT NULL,
	"label" text NOT NULL,
	"field" text NOT NULL,
	"base" jsonb,
	"ours" jsonb,
	"theirs" jsonb,
	"merged_commit_id" varchar(255) NOT NULL,
	"resolution" text,
	"resolved_value" jsonb,
	"resolved_by_id" varchar(255),
	"resolved_at" timestamp with time zone,
	"merge_commit_id" varchar(255),
	"created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "conflict_branch_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."course-video-manager_branch"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "conflict_merged_commit_fk" FOREIGN KEY ("merged_commit_id") REFERENCES "public"."course-video-manager_commit"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "conflict_merge_commit_fk" FOREIGN KEY ("merge_commit_id") REFERENCES "public"."course-video-manager_commit"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "conflict_resolved_by_fk" FOREIGN KEY ("resolved_by_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "conflict_rule_valid" CHECK ("course-video-manager_conflict"."rule" IN ('field', 'text', 'move', 'neighbour', 'gap', 'archive', 'parent', 'end', 'cycle')),
	CONSTRAINT "conflict_resolution_valid" CHECK ("course-video-manager_conflict"."resolution" IS NULL OR "course-video-manager_conflict"."resolution" IN ('ours', 'theirs', 'edited'))
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "conflict_branch_id_idx" ON "course-video-manager_conflict" USING btree ("branch_id");--> statement-breakpoint
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT IF EXISTS "edit_entity_kind_valid";--> statement-breakpoint
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_entity_kind_valid" CHECK ("course-video-manager_edit"."entity_kind" IN ('section', 'lesson', 'video', 'clip', 'chapter', 'learning-goal', 'clip-mockup', 'overlay', 'clip-web-link', 'posting-queue-entry', 'commit', 'course-member', 'course', 'pitch', 'diagram', 'diagram-component', 'thumbnail', 'clip-mockup-comment', 'video-file', 'learning-goal-dependency', 'planning-diagram', 'placement', 'branch', 'branch-editor', 'conflict'));--> statement-breakpoint
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT IF EXISTS "edit_action_valid";--> statement-breakpoint
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_action_valid" CHECK ("course-video-manager_edit"."action" IN ('create', 'update', 'move', 'archive', 'restore', 'delete', 'commit', 'revert', 'publish', 'grant', 'revoke', 'resolve'));
