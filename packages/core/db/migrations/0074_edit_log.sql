-- The Edit Log (#3006, spec #3003): one append-only Edit per write, naming
-- the Acting User, the time, the Course, the Branch (always `main` until
-- Branches exist), the entity kind, its Lineage (or id) and the action.
-- Additive only: one new table, a trigger function and a trigger.
--
-- A trigger refuses every UPDATE and DELETE on an Edit, so nobody rewrites
-- the record, an agent with a bug included.
--
-- Backfill: one `commit` Edit per existing Commit (every non-Draft row of the
-- commit table), at the Commit's creation time, attributed to Matt
-- (`user_matt`, a migration constant) and marked backfilled. Its id is
-- derived from the Commit's, so a second run inserts nothing.
--
-- Restore SQL is in the PR (and run by migrations-edit-log.test.ts): dropping
-- the table and the function undoes all of it.
CREATE TABLE IF NOT EXISTS "course-video-manager_edit" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"course_id" varchar(255),
	"branch" text DEFAULT 'main' NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_lineage" varchar(255) NOT NULL,
	"action" text NOT NULL,
	"commit_id" varchar(255),
	"job_id" varchar(255),
	"backfilled" boolean DEFAULT false NOT NULL,
	CONSTRAINT "edit_user_fk" FOREIGN KEY ("user_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "edit_entity_kind_valid" CHECK ("course-video-manager_edit"."entity_kind" IN ('section', 'lesson', 'video', 'clip', 'chapter', 'learning-goal', 'clip-mockup', 'overlay', 'clip-web-link', 'posting-queue-entry', 'commit')),
	CONSTRAINT "edit_action_valid" CHECK ("course-video-manager_edit"."action" IN ('create', 'update', 'move', 'archive', 'restore', 'delete', 'commit', 'revert', 'publish', 'grant', 'revoke'))
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "edit_at_idx" ON "course-video-manager_edit" USING btree ("at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "edit_course_id_idx" ON "course-video-manager_edit" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "edit_user_id_idx" ON "course-video-manager_edit" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "edit_entity_lineage_idx" ON "course-video-manager_edit" USING btree ("entity_lineage");--> statement-breakpoint
CREATE OR REPLACE FUNCTION "course-video-manager_edit_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'The Edit Log is append-only: % of an Edit is refused', TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "edit_append_only" ON "course-video-manager_edit";--> statement-breakpoint
CREATE TRIGGER "edit_append_only" BEFORE UPDATE OR DELETE ON "course-video-manager_edit" FOR EACH ROW EXECUTE FUNCTION "course-video-manager_edit_append_only"();--> statement-breakpoint
INSERT INTO "course-video-manager_edit" ("id", "at", "user_id", "course_id", "branch", "entity_kind", "entity_lineage", "action", "commit_id", "backfilled")
SELECT 'edit_backfill_commit_' || c."id", c."created_at", 'user_matt', c."course_id", 'main', 'commit', c."id", 'commit', c."id", true
FROM "course-video-manager_commit" c
WHERE c."state" <> 'draft'
ON CONFLICT ("id") DO NOTHING;
