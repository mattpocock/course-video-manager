-- Branch storage (#3028, spec #3022, ADR 0069): Branches become rows and
-- Commits form a graph. Nothing changes for today's one-Draft workflow.
--
--   branch          a Course's Branches: name, owner, state, head Commit,
--                   Merge Base, created and closed at. A name is unique among
--                   a Course's open Branches; `main` has no owner.
--   branch_editor   the people a Branch's owner lets edit it (none yet).
--   commit_parent   a Commit's parents, by position: 0 is the Commit before it
--                   on its Branch (a merge Commit will add 1).
--   commit.branch_id
--                   the Branch a Commit was made on, or a Draft belongs to.
--
-- New tables and a nullable column, so the code already serving keeps working.
-- It writes existing rows, though:
--   1. one `main` Branch per Course, open, no owner, its head the Course's
--      newest Commit by (created_at, id), or NULL for a Course with none;
--   2. every existing Commit and Draft gets `branch_id` = its Course's `main`;
--   3. Commit parents: each Course's Commits (not its Draft) form one chain by
--      (created_at, id), each linked to the one before it.
-- Then three triggers keep it true for every later writer, including a CVM
-- from before this migration: a new Course gets its `main`, a row inserted
-- with no Branch joins `main`, and a new Commit links the head as its parent
-- and becomes the head (BRANCH_TRIGGERS_SQL in packages/core/db/schema-branch-sql.ts,
-- the same statements).
--
-- Idempotent: a second run changes nothing. Restore SQL is in the PR, and
-- migrations-branch-storage.test.ts runs it verbatim.
CREATE TABLE IF NOT EXISTS "course-video-manager_branch" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"course_id" varchar(255) NOT NULL,
	"name" text NOT NULL,
	"owner_id" varchar(255),
	"state" text DEFAULT 'open' NOT NULL,
	"head_commit_id" varchar(255),
	"merge_base_commit_id" varchar(255),
	"created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "branch_course_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course-video-manager_course"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "branch_owner_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "branch_head_commit_fk" FOREIGN KEY ("head_commit_id") REFERENCES "public"."course-video-manager_commit"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "branch_merge_base_commit_fk" FOREIGN KEY ("merge_base_commit_id") REFERENCES "public"."course-video-manager_commit"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "branch_state_valid" CHECK ("course-video-manager_branch"."state" IN ('open', 'merged', 'deleted')),
	CONSTRAINT "branch_closed_when_not_open" CHECK (("course-video-manager_branch"."state" = 'open') = ("course-video-manager_branch"."closed_at" IS NULL)),
	CONSTRAINT "branch_main_has_no_owner" CHECK ("course-video-manager_branch"."name" <> 'main' OR "course-video-manager_branch"."owner_id" IS NULL)
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "branch_open_name_uniq" ON "course-video-manager_branch" USING btree ("course_id","name") WHERE "course-video-manager_branch"."state" = 'open';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "branch_course_id_idx" ON "course-video-manager_branch" USING btree ("course_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "course-video-manager_branch_editor" (
	"branch_id" varchar(255) NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"added_by_id" varchar(255) NOT NULL,
	"added_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "course-video-manager_branch_editor_branch_id_user_id_pk" PRIMARY KEY("branch_id","user_id"),
	CONSTRAINT "branch_editor_branch_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."course-video-manager_branch"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "branch_editor_user_fk" FOREIGN KEY ("user_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "branch_editor_added_by_fk" FOREIGN KEY ("added_by_id") REFERENCES "public"."course-video-manager_user"("id") ON DELETE no action ON UPDATE no action
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "branch_editor_user_id_idx" ON "course-video-manager_branch_editor" USING btree ("user_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "course-video-manager_commit_parent" (
	"commit_id" varchar(255) NOT NULL,
	"parent_id" varchar(255) NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "course-video-manager_commit_parent_commit_id_position_pk" PRIMARY KEY("commit_id","position"),
	CONSTRAINT "commit_parent_commit_fk" FOREIGN KEY ("commit_id") REFERENCES "public"."course-video-manager_commit"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "commit_parent_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."course-video-manager_commit"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "commit_parent_position_valid" CHECK ("course-video-manager_commit_parent"."position" IN (0, 1)),
	CONSTRAINT "commit_parent_not_itself" CHECK ("course-video-manager_commit_parent"."commit_id" <> "course-video-manager_commit_parent"."parent_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "commit_parent_parent_id_idx" ON "course-video-manager_commit_parent" USING btree ("parent_id");--> statement-breakpoint
ALTER TABLE "course-video-manager_commit" ADD COLUMN IF NOT EXISTS "branch_id" varchar(255);--> statement-breakpoint
ALTER TABLE "course-video-manager_commit" DROP CONSTRAINT IF EXISTS "commit_branch_fk";--> statement-breakpoint
ALTER TABLE "course-video-manager_commit" ADD CONSTRAINT "commit_branch_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."course-video-manager_branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "commit_branch_id_idx" ON "course-video-manager_commit" USING btree ("branch_id");--> statement-breakpoint
INSERT INTO "course-video-manager_branch" ("id", "course_id", "name", "head_commit_id")
SELECT gen_random_uuid()::text, co."id", 'main', (
  SELECT c."id" FROM "course-video-manager_commit" c
  WHERE c."course_id" = co."id" AND c."state" <> 'draft'
  ORDER BY c."created_at" DESC, c."id" DESC
  LIMIT 1
)
FROM "course-video-manager_course" co
ON CONFLICT ("course_id", "name") WHERE "state" = 'open' DO NOTHING;--> statement-breakpoint
UPDATE "course-video-manager_commit" c
SET "branch_id" = b."id"
FROM "course-video-manager_branch" b
WHERE c."branch_id" IS NULL
  AND b."course_id" = c."course_id" AND b."name" = 'main' AND b."state" = 'open';--> statement-breakpoint
INSERT INTO "course-video-manager_commit_parent" ("commit_id", "parent_id", "position")
SELECT chain."id", chain."parent_id", 0
FROM (
  SELECT c."id", lag(c."id") OVER (
    PARTITION BY c."course_id" ORDER BY c."created_at", c."id"
  ) AS "parent_id"
  FROM "course-video-manager_commit" c
  WHERE c."state" <> 'draft'
) chain
WHERE chain."parent_id" IS NOT NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "course-video-manager_course_main_branch"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	INSERT INTO "course-video-manager_branch" ("id", "course_id", "name")
	VALUES (gen_random_uuid()::text, NEW."id", 'main')
	ON CONFLICT ("course_id", "name") WHERE "state" = 'open' DO NOTHING;
	RETURN NULL;
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "course_main_branch" ON "course-video-manager_course";--> statement-breakpoint
CREATE TRIGGER "course_main_branch" AFTER INSERT ON "course-video-manager_course" FOR EACH ROW EXECUTE FUNCTION "course-video-manager_course_main_branch"();--> statement-breakpoint
CREATE OR REPLACE FUNCTION "course-video-manager_commit_on_branch"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NEW."branch_id" IS NULL THEN
		INSERT INTO "course-video-manager_branch" ("id", "course_id", "name")
		VALUES (gen_random_uuid()::text, NEW."course_id", 'main')
		ON CONFLICT ("course_id", "name") WHERE "state" = 'open' DO NOTHING;
		SELECT b."id" INTO NEW."branch_id"
		FROM "course-video-manager_branch" b
		WHERE b."course_id" = NEW."course_id" AND b."name" = 'main' AND b."state" = 'open';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "commit_on_branch" ON "course-video-manager_commit";--> statement-breakpoint
CREATE TRIGGER "commit_on_branch" BEFORE INSERT ON "course-video-manager_commit" FOR EACH ROW EXECUTE FUNCTION "course-video-manager_commit_on_branch"();--> statement-breakpoint
CREATE OR REPLACE FUNCTION "course-video-manager_commit_moves_head"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
	head_id varchar(255);
	head_at timestamp with time zone;
	parent varchar(255);
BEGIN
	SELECT b."head_commit_id" INTO head_id
	FROM "course-video-manager_branch" b
	WHERE b."id" = NEW."branch_id"
	FOR UPDATE;
	SELECT c."created_at" INTO head_at
	FROM "course-video-manager_commit" c
	WHERE c."id" = head_id;
	IF head_id IS NULL OR NEW."created_at" >= head_at THEN
		parent := head_id;
		UPDATE "course-video-manager_branch" SET "head_commit_id" = NEW."id"
		WHERE "id" = NEW."branch_id";
	ELSE
		SELECT c."id" INTO parent
		FROM "course-video-manager_commit" c
		WHERE c."branch_id" = NEW."branch_id" AND c."state" <> 'draft'
			AND c."id" <> NEW."id" AND c."created_at" <= NEW."created_at"
		ORDER BY c."created_at" DESC, c."id" DESC
		LIMIT 1;
	END IF;
	IF parent IS NOT NULL THEN
		INSERT INTO "course-video-manager_commit_parent" ("commit_id", "parent_id", "position")
		VALUES (NEW."id", parent, 0)
		ON CONFLICT DO NOTHING;
	END IF;
	RETURN NULL;
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "commit_moves_head" ON "course-video-manager_commit";--> statement-breakpoint
CREATE TRIGGER "commit_moves_head" AFTER INSERT ON "course-video-manager_commit" FOR EACH ROW WHEN (NEW."state" <> 'draft' AND NEW."branch_id" IS NOT NULL) EXECUTE FUNCTION "course-video-manager_commit_moves_head"();
