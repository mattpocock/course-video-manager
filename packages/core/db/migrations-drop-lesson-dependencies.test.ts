import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0091_drop_lesson_dependencies";
const LESSONS = `"course-video-manager_lesson"`;

const BACKUP_TABLE_THE_PR_BODY_PG_DUMPS = `
CREATE TABLE "lesson_dependencies_0091_backup" AS
SELECT "id", "dependencies" FROM "course-video-manager_lesson"
WHERE "dependencies" IS NOT NULL;
`;

const RESTORE_SQL_IN_PR_BODY = `
ALTER TABLE "course-video-manager_lesson" ADD COLUMN "dependencies" text[];
UPDATE "course-video-manager_lesson" l SET "dependencies" = b."dependencies"
FROM "lesson_dependencies_0091_backup" b
WHERE l."id" = b."id";
DROP TABLE "lesson_dependencies_0091_backup";
`;

describe(`${TAG} drops the Lesson Dependencies column`, () => {
  it(
    "drops the column and nothing else of the Lessons, and the restore SQL in its PR puts every value back from the dumped backup table, NULL and empty included",
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      const hasColumn = async () =>
        (
          await rows(`
            SELECT 1 FROM information_schema.columns
            WHERE table_name = 'course-video-manager_lesson'
              AND column_name = 'dependencies'
          `)
        ).length === 1;
      const lessons = () =>
        rows(`SELECT id, title, "order" FROM ${LESSONS} ORDER BY id`);
      try {
        await exec(`
          INSERT INTO "course-video-manager_course" (id, name) VALUES ('course', 'Course');
          INSERT INTO "course-video-manager_commit" (id, course_id, name, state) VALUES ('draft', 'course', '', 'draft');
          INSERT INTO "course-video-manager_section" (id, commit_id, lineage_id, title, "order") VALUES ('s', 'draft', 'sec', '01', 1);
          INSERT INTO ${LESSONS} (id, section_id, lineage_id, title, "order", dependencies) VALUES
            ('none', 's', 'L-none', 'None', 1, NULL),
            ('empty', 's', 'L-empty', 'Empty', 2, ARRAY[]::text[]),
            ('one', 's', 'L-one', 'One', 3, ARRAY['none']),
            ('two', 's', 'L-two', 'Two', 4, ARRAY['one', 'missing-row']);
        `);
        const dependencies = async () =>
          Object.fromEntries(
            (await rows(`SELECT id, dependencies FROM ${LESSONS}`)).map(
              (row) => [String(row.id), row.dependencies]
            )
          );
        const before = await dependencies();
        const lessonsBefore = await lessons();
        await exec(BACKUP_TABLE_THE_PR_BODY_PG_DUMPS);

        await migrateThrough(db, TAG);

        expect(await hasColumn()).toBe(false);
        expect(await lessons()).toEqual(lessonsBefore);

        await exec(RESTORE_SQL_IN_PR_BODY);

        expect(await hasColumn()).toBe(true);
        expect(await dependencies()).toEqual(before);
        expect(before).toEqual({
          none: null,
          empty: [],
          one: ["none"],
          two: ["one", "missing-row"],
        });
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
