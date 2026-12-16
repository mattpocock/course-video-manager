import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0072_lesson_dependency_repair";
const LESSONS = `"course-video-manager_lesson"`;
const BACKUP = `"course-video-manager_lesson_dependency_repair_backup"`;

const RESTORE_SQL_IN_PR_BODY = `
UPDATE "course-video-manager_lesson" l SET "dependencies" = b."dependencies"
FROM "course-video-manager_lesson_dependency_repair_backup" b
WHERE l."id" = b."lesson_id";
`;

describe(`${TAG} re-points Lesson Dependencies into their own version`, () => {
  it(
    "re-points cross-Course ones by title and cross-version ones by Lineage when unambiguous, leaves the rest, and is undone exactly by the restore SQL in its PR",
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      const dependencies = async () =>
        Object.fromEntries(
          (await rows(`SELECT id, dependencies FROM ${LESSONS}`)).map((row) => [
            String(row.id),
            row.dependencies,
          ])
        );
      try {
        await exec(`
          INSERT INTO "course-video-manager_course" (id, name) VALUES ('source', 'Source'), ('duplicate', 'Duplicate');
          INSERT INTO "course-video-manager_commit" (id, course_id, name, state) VALUES
            ('source-draft', 'source', '', 'draft'),
            ('source-v1', 'source', 'v1', 'none'),
            ('duplicate-draft', 'duplicate', '', 'draft');
          INSERT INTO "course-video-manager_section" (id, commit_id, lineage_id, title, "order") VALUES
            ('s', 'source-draft', 'sec', '01', 1),
            ('s1', 'source-v1', 'sec', '01', 1),
            ('c', 'duplicate-draft', 'csec', '01', 1);
          INSERT INTO ${LESSONS} (id, section_id, lineage_id, title, "order", archived, dependencies) VALUES
            ('setup', 's', 'L-setup', 'Setup', 1, false, NULL),
            ('basics', 's', 'L-basics', 'Basics', 2, false, NULL),
            ('twin', 's', 'L-twin', 'Twin', 3, false, NULL),
            ('only-in-source', 's', 'L-only', 'Only', 4, false, NULL),
            ('again', 's', 'L-again', 'Again', 5, false, NULL),
            ('not-in-v1', 's', 'L-new', 'New', 6, false, NULL),
            ('setup1', 's1', 'L-setup', 'Setup', 1, false, NULL),
            ('basics1', 's1', 'L-basics', 'Basics', 2, false, ARRAY['setup']),
            ('mixed1', 's1', 'L-mixed', 'Mixed', 3, false, ARRAY['setup', 'setup1', 'basics']),
            ('gone1', 's1', 'L-gone', 'Gone', 4, false, ARRAY['not-in-v1']),
            ('fine1', 's1', 'L-fine', 'Fine', 5, false, ARRAY['setup1']),
            ('c-setup', 'c', 'C-setup', 'Setup', 1, false, ARRAY['setup']),
            ('c-basics', 'c', 'C-basics', 'Basics', 2, false, ARRAY['only-in-source', 'setup', 'twin']),
            ('c-twin-a', 'c', 'C-twin-a', 'Twin', 3, false, NULL),
            ('c-twin-b', 'c', 'C-twin-b', 'Twin', 4, false, ARRAY['setup']),
            ('c-again-archived', 'c', 'C-again-archived', 'Again', 5, true, NULL),
            ('c-again', 'c', 'C-again', 'Again', 6, false, NULL),
            ('c-next', 'c', 'C-next', 'Next', 7, false, ARRAY['again', 'missing-row', 'c-setup']),
            ('c-archived', 'c', 'C-archived', 'Basics', 8, true, ARRAY['basics']),
            ('c-empty', 'c', 'C-empty', 'Empty', 9, false, ARRAY[]::text[]);
        `);
        const before = await dependencies();

        await migrateThrough(db, TAG);

        const commitRowsRepointedByLineage = { basics1: ["setup1"] };
        const repeatDroppedInOrder = { mixed1: ["setup1", "basics1"] };
        const duplicateRowsRepointedByTitle = {
          "c-basics": ["only-in-source", "c-setup", "twin"],
          "c-twin-b": ["c-setup"],
          "c-next": ["c-again", "missing-row", "c-setup"],
          "c-archived": ["c-basics"],
        };
        const lineageAbsentOrTitleOnlyMatchesItself = {
          gone1: ["not-in-v1"],
          "c-setup": ["setup"],
        };
        expect(await dependencies()).toEqual({
          ...before,
          ...commitRowsRepointedByLineage,
          ...repeatDroppedInOrder,
          ...duplicateRowsRepointedByTitle,
          ...lineageAbsentOrTitleOnlyMatchesItself,
        });

        const backup = await rows(
          `SELECT lesson_id, dependencies FROM ${BACKUP} ORDER BY lesson_id`
        );
        expect(backup).toEqual([
          { lesson_id: "basics1", dependencies: ["setup"] },
          { lesson_id: "c-archived", dependencies: ["basics"] },
          {
            lesson_id: "c-basics",
            dependencies: ["only-in-source", "setup", "twin"],
          },
          {
            lesson_id: "c-next",
            dependencies: ["again", "missing-row", "c-setup"],
          },
          { lesson_id: "c-twin-b", dependencies: ["setup"] },
          { lesson_id: "mixed1", dependencies: ["setup", "setup1", "basics"] },
        ]);

        await exec(RESTORE_SQL_IN_PR_BODY);

        expect(await dependencies()).toEqual(before);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
