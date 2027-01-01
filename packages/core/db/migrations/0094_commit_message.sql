-- A Commit has a message (decision mattpocock/personal-wiki#1257, cookout
-- #cvm 16679-16682): one text, as in git, whose first line is its summary.
-- This migration rewrites existing rows, so Matt merges it.
--
-- Adds the column and fills it on every existing Commit and Draft from the
-- name and description it was made with: the name, then, when the description
-- is not empty, a blank line and the description. The name and description
-- columns are left as they are; the app keeps writing them (the summary line,
-- and the rest) until a later migration, on Matt's word, drops them.
--
-- Safe for the previous code: the deployment still serving while this runs,
-- and a local CVM on an older checkout, insert Commits with a name and
-- description but no message. A BEFORE INSERT trigger fills an empty message
-- the same way, so no Commit is left without one.
--
-- Idempotent: only a row whose message is still empty is filled, and the
-- column and trigger are created only if missing. Restore SQL is in
-- db/restore/, and migrations-commit-message.test.ts runs it verbatim.
ALTER TABLE "course-video-manager_commit" ADD COLUMN IF NOT EXISTS "message" text DEFAULT '' NOT NULL;--> statement-breakpoint
UPDATE "course-video-manager_commit" SET "message" = "name" || CASE WHEN "description" <> '' THEN E'\n\n' || "description" ELSE '' END WHERE "message" = '';--> statement-breakpoint
CREATE OR REPLACE FUNCTION "course-video-manager_commit_message_from_name"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NEW."message" = '' THEN
		NEW."message" := NEW."name" || CASE WHEN NEW."description" <> '' THEN E'\n\n' || NEW."description" ELSE '' END;
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "commit_message_from_name" ON "course-video-manager_commit";--> statement-breakpoint
CREATE TRIGGER "commit_message_from_name" BEFORE INSERT ON "course-video-manager_commit" FOR EACH ROW EXECUTE FUNCTION "course-video-manager_commit_message_from_name"();
