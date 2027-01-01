export const BRANCH_TRIGGERS_SQL = [
  `CREATE OR REPLACE FUNCTION "course-video-manager_course_main_branch"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	INSERT INTO "course-video-manager_branch" ("id", "course_id", "name")
	VALUES (gen_random_uuid()::text, NEW."id", 'main')
	ON CONFLICT ("course_id", "name") WHERE "state" = 'open' DO NOTHING;
	RETURN NULL;
END;
$$`,
  `DROP TRIGGER IF EXISTS "course_main_branch" ON "course-video-manager_course"`,
  `CREATE TRIGGER "course_main_branch" AFTER INSERT ON "course-video-manager_course" FOR EACH ROW EXECUTE FUNCTION "course-video-manager_course_main_branch"()`,
  `CREATE OR REPLACE FUNCTION "course-video-manager_commit_on_branch"() RETURNS trigger LANGUAGE plpgsql AS $$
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
$$`,
  `DROP TRIGGER IF EXISTS "commit_on_branch" ON "course-video-manager_commit"`,
  `CREATE TRIGGER "commit_on_branch" BEFORE INSERT ON "course-video-manager_commit" FOR EACH ROW EXECUTE FUNCTION "course-video-manager_commit_on_branch"()`,
  `CREATE OR REPLACE FUNCTION "course-video-manager_commit_moves_head"() RETURNS trigger LANGUAGE plpgsql AS $$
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
$$`,
  `DROP TRIGGER IF EXISTS "commit_moves_head" ON "course-video-manager_commit"`,
  `CREATE TRIGGER "commit_moves_head" AFTER INSERT ON "course-video-manager_commit" FOR EACH ROW WHEN (NEW."state" <> 'draft' AND NEW."branch_id" IS NOT NULL) EXECUTE FUNCTION "course-video-manager_commit_moves_head"()`,
] as const;

export const DRAFT_BRANCH_TRIGGER_SQL = [
  `CREATE OR REPLACE FUNCTION "course-video-manager_commit_on_branch"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NEW."branch_id" IS NULL THEN
		INSERT INTO "course-video-manager_branch" ("id", "course_id", "name")
		VALUES (gen_random_uuid()::text, NEW."course_id", 'main')
		ON CONFLICT ("course_id", "name") WHERE "state" = 'open' DO NOTHING;
		IF NEW."state" = 'draft' THEN
			INSERT INTO "course-video-manager_branch" ("id", "course_id", "name", "owner_id", "head_commit_id", "merge_base_commit_id")
			SELECT 'draft-of-' || NEW."id", m."course_id", 'draft',
				(SELECT u."id" FROM "course-video-manager_user" u WHERE u."id" = 'user_matt'),
				m."head_commit_id", m."head_commit_id"
			FROM "course-video-manager_branch" m
			WHERE m."course_id" = NEW."course_id" AND m."name" = 'main' AND m."state" = 'open'
			ON CONFLICT DO NOTHING;
			SELECT b."id" INTO NEW."branch_id"
			FROM "course-video-manager_branch" b
			WHERE b."id" = 'draft-of-' || NEW."id";
			IF NEW."branch_id" IS NULL THEN
				RAISE EXCEPTION 'main has no Draft, and Course % already has an open Branch named draft: insert the Draft with its Branch', NEW."course_id";
			END IF;
		ELSE
			SELECT b."id" INTO NEW."branch_id"
			FROM "course-video-manager_branch" b
			WHERE b."course_id" = NEW."course_id" AND b."name" = 'main' AND b."state" = 'open';
		END IF;
	END IF;
	RETURN NEW;
END;
$$`,
] as const;

export const COMMIT_MESSAGE_TRIGGER_SQL = [
  `CREATE OR REPLACE FUNCTION "course-video-manager_commit_message_from_name"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NEW."message" = '' THEN
		NEW."message" := NEW."name" || CASE WHEN NEW."description" <> '' THEN E'\\n\\n' || NEW."description" ELSE '' END;
	END IF;
	RETURN NEW;
END;
$$`,
  `DROP TRIGGER IF EXISTS "commit_message_from_name" ON "course-video-manager_commit"`,
  `CREATE TRIGGER "commit_message_from_name" BEFORE INSERT ON "course-video-manager_commit" FOR EACH ROW EXECUTE FUNCTION "course-video-manager_commit_message_from_name"()`,
] as const;
