UPDATE "course-video-manager_commit" d SET "branch_id" = m."id" FROM "course-video-manager_branch" moved JOIN "course-video-manager_branch" m ON m."course_id" = moved."course_id" AND m."name" = 'main' AND m."state" = 'open' WHERE d."branch_id" = moved."id" AND d."state" = 'draft' AND moved."id" = 'draft-of-' || d."id";
DELETE FROM "course-video-manager_branch" b WHERE b."id" LIKE 'draft-of-%' AND NOT EXISTS (SELECT 1 FROM "course-video-manager_commit" c WHERE c."branch_id" = b."id");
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
$$;
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1798460667647;
