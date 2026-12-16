-- Logins and Login Requests (#3007, spec #3003): `cvm login`, copying
-- cookout's browser-approval login (its ADRs 0047 and 0145), a little simpler.
-- Additive only: two new tables, nothing existing is touched, so no backfill.
--
--   login           one device or machine a Person is signed in on; renews
--                   on use, ends after 90 days unused; only its hash is kept
--   login_request   `cvm login` waiting for approval; 10 minutes; only the
--                   hash of its request id is kept
--
-- Idempotent: a second run changes nothing.
--
-- Restore SQL is in the PR (and run by migrations-logins.test.ts): dropping
-- the two tables undoes all of it.
CREATE TABLE IF NOT EXISTS "course-video-manager_login" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"secret_hash" text NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"kind" text NOT NULL,
	"where" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"last_used_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	CONSTRAINT "course-video-manager_login_user_id_course-video-manager_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "login_kind_valid" CHECK ("course-video-manager_login"."kind" IN ('desktop', 'cli')),
	CONSTRAINT "login_end_reason_valid" CHECK ("course-video-manager_login"."end_reason" IN ('logout', 'revoked', 'expired')),
	CONSTRAINT "login_ended_has_reason" CHECK (("course-video-manager_login"."ended_at" IS NULL) = ("course-video-manager_login"."end_reason" IS NULL))
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "login_user_idx" ON "course-video-manager_login" USING btree ("user_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "course-video-manager_login_request" (
	"request_hash" text PRIMARY KEY NOT NULL,
	"user_code" text NOT NULL,
	"host" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"approved_by_user_id" varchar(255),
	"approved_with_login_id" varchar(255),
	"approved_at" timestamp with time zone,
	CONSTRAINT "login_request_user_code_uniq" UNIQUE("user_code"),
	CONSTRAINT "course-video-manager_login_request_approved_by_user_id_course-video-manager_user_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "course-video-manager_login_request_approved_with_login_id_course-video-manager_login_id_fk" FOREIGN KEY ("approved_with_login_id") REFERENCES "public"."course-video-manager_login"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "login_request_approval_complete" CHECK (("course-video-manager_login_request"."approved_by_user_id" IS NULL) = ("course-video-manager_login_request"."approved_at" IS NULL))
);
