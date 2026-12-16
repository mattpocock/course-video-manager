-- Users (#3004, spec #3003): every request and process knows its Acting User.
-- Additive only: one new table, and one column on api_token with a default,
-- so a writer from before this migration still mints a working token.
--
-- Backfill, from migration constants (never from a secret):
--   user_matt         `matt`, the first Person, an Admin
--   user_matt_legacy  `matt/legacy`, an Agent Matt owns, which every existing
--                     API Token now belongs to; so every CVM_API_TOKEN keeps
--                     working, and now authenticates as `matt/legacy`
--
-- A check refuses an Agent with no owner and a Person with one, and an Admin
-- who is not a Person. Idempotent: a second run changes nothing.
--
-- Restore SQL is in the PR (and run by migrations-users.test.ts): dropping
-- the column and the table undoes all of it.
CREATE TABLE IF NOT EXISTS "course-video-manager_user" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"display_name" text NOT NULL,
	"kind" text NOT NULL,
	"owner_id" varchar(255),
	"is_admin" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"deactivated_at" timestamp with time zone,
	CONSTRAINT "user_name_uniq" UNIQUE("name"),
	CONSTRAINT "user_owner_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "user_kind_valid" CHECK ("course-video-manager_user"."kind" IN ('person', 'agent')),
	CONSTRAINT "user_owner_matches_kind" CHECK (("course-video-manager_user"."kind" = 'agent') = ("course-video-manager_user"."owner_id" IS NOT NULL)),
	CONSTRAINT "user_admin_is_person" CHECK (NOT "course-video-manager_user"."is_admin" OR "course-video-manager_user"."kind" = 'person')
);--> statement-breakpoint
INSERT INTO "course-video-manager_user" ("id", "name", "display_name", "kind", "owner_id", "is_admin")
VALUES ('user_matt', 'matt', 'Matt Pocock', 'person', NULL, true)
ON CONFLICT ("id") DO NOTHING;--> statement-breakpoint
INSERT INTO "course-video-manager_user" ("id", "name", "display_name", "kind", "owner_id", "is_admin")
VALUES ('user_matt_legacy', 'matt/legacy', 'Legacy API Tokens', 'agent', 'user_matt', false)
ON CONFLICT ("id") DO NOTHING;--> statement-breakpoint
ALTER TABLE "course-video-manager_api_token" ADD COLUMN IF NOT EXISTS "owner_id" varchar(255) DEFAULT 'user_matt_legacy' NOT NULL;--> statement-breakpoint
ALTER TABLE "course-video-manager_api_token" DROP CONSTRAINT IF EXISTS "course-video-manager_api_token_owner_id_course-video-manager_user_id_fk";--> statement-breakpoint
ALTER TABLE "course-video-manager_api_token" ADD CONSTRAINT "course-video-manager_api_token_owner_id_course-video-manager_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action;
