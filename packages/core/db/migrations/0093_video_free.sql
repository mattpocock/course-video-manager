-- Free Video (#3147): a Video can be marked free, released free on YouTube
-- and the AI Hero site while the rest of its Course is paid. Only a flag:
-- nothing publishes from it. It is a Video field of the Course tree, so it is
-- written on a Branch's Draft and carried by Commit, Merge and Duplicate
-- Course like any other.
-- Additive only: one new column with a constant default. Every existing Video
-- reads as not free, and no row is rewritten.
-- Idempotent: a second run changes nothing. Restore SQL is in the PR, and
-- migrations-video-free.test.ts runs it verbatim.
ALTER TABLE "course-video-manager_video" ADD COLUMN IF NOT EXISTS "free" boolean DEFAULT false NOT NULL;
