-- Agent Keys can have a custom expiry, including never (#3068; decision
-- personal-wiki#1135): an Agent Key with no expiry stores a NULL `expires_at`.
-- Additive only: dropping NOT NULL changes no row, and every existing key keeps
-- its expiry. Idempotent: dropping NOT NULL from a nullable column is a no-op.
--
-- Restore SQL is in the PR (and run by migrations-api-token-expiry-nullable.test.ts).
ALTER TABLE "course-video-manager_api_token" ALTER COLUMN "expires_at" DROP NOT NULL;
