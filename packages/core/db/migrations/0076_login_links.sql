-- Login Links (#3011, spec #3003): a Person with no Login yet gets in with a
-- one-time link an Admin hands over by hand. There is no email.
-- Additive only: one new table, nothing existing is touched, so no backfill.
--
--   login_link   good for 15 minutes, redeemed once into a CLI or desktop
--                Login; only the hash of its secret is kept
--
-- Idempotent: a second run changes nothing.
--
-- Restore SQL is in the PR (and run by migrations-login-links.test.ts):
-- dropping the table undoes all of it.
CREATE TABLE IF NOT EXISTS "course-video-manager_login_link" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"secret_hash" text NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"created_by_user_id" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "course-video-manager_login_link_user_id_course-video-manager_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "course-video-manager_login_link_created_by_user_id_course-video-manager_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "login_link_user_idx" ON "course-video-manager_login_link" USING btree ("user_id");
