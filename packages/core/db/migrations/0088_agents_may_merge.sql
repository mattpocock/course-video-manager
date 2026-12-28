-- Agents may merge Change Requests (#3036, spec #3022, decisions
-- mattpocock/personal-wiki#1104 and #1138): a per-Course setting, off by
-- default, that lets an Agent whose owner holds Can Merge merge a Change
-- Request (and, holding Can Publish, publish). With it on, the merge's Edit
-- carries the Agent's approval note: where the approval was given.
-- Additive only: two new columns. Every existing Course reads the default
-- (off), every existing Edit has no note, and no row is rewritten.
-- Idempotent: a second run changes nothing. Restore SQL is in the PR, and
-- migrations-agents-may-merge.test.ts runs it verbatim.
ALTER TABLE "course-video-manager_course" ADD COLUMN IF NOT EXISTS "agents_may_merge" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "course-video-manager_edit" ADD COLUMN IF NOT EXISTS "note" text;
