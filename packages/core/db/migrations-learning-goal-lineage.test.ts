import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0069_learning_goal_lineage";
const GOALS = `"course-video-manager_learning_goal"`;

const RESTORE_SQL_IN_PR_BODY = `
ALTER TABLE "course-video-manager_learning_goal" DROP COLUMN "lineage_id";
`;

describe(`${TAG} gives each Learning Goal a lineage`, () => {
  it(
    "makes each Draft goal its own lineage, gives a Commit's goal its unambiguous Draft goal's, fills new goals, and is undone by the restore SQL in its PR",
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      try {
        await exec(`
          INSERT INTO "course-video-manager_course" (id, name) VALUES ('course', 'Course'), ('other', 'Other');
          INSERT INTO "course-video-manager_commit" (id, course_id, name, state) VALUES
            ('draft', 'course', '', 'draft'),
            ('v1', 'course', 'v1', 'none'),
            ('other-draft', 'other', '', 'draft');
          INSERT INTO "course-video-manager_section" (id, commit_id, lineage_id, title, "order") VALUES
            ('s', 'draft', 'section', '01', 1),
            ('s1', 'v1', 'section', '01', 1);
          INSERT INTO "course-video-manager_lesson" (id, section_id, lineage_id, title, "order") VALUES
            ('one', 's', 'lesson-one', '01.01', 1),
            ('two', 's', 'lesson-two', '01.02', 2),
            ('one1', 's1', 'lesson-one', '01.01', 1),
            ('two1', 's1', 'lesson-two', '01.02', 2);
          INSERT INTO ${GOALS} (id, commit_id, lesson_id, title, "order", archived) VALUES
            ('a', 'draft', 'one', 'A', 1, false),
            ('b', 'draft', NULL, 'B', 2, false),
            ('dup-1', 'draft', 'one', 'Dup', 3, false),
            ('dup-2', 'draft', 'one', 'Dup', 4, false),
            ('gone', 'draft', 'one', 'Gone', 5, true),
            ('back-old', 'draft', 'one', 'Back', 6, true),
            ('back', 'draft', 'one', 'Back', 7, false),
            ('a1', 'v1', 'one1', 'A', 1, false),
            ('b1', 'v1', NULL, 'B', 2, false),
            ('dup1', 'v1', 'one1', 'Dup', 3, false),
            ('gone1', 'v1', 'one1', 'Gone', 5, false),
            ('back1', 'v1', 'one1', 'Back', 7, false),
            ('moved1', 'v1', 'two1', 'A', 8, false),
            ('twin1', 'v1', NULL, 'Twin', 9, false),
            ('twin2', 'v1', NULL, 'Twin', 10, false),
            ('lonely1', 'v1', 'one1', 'Lonely', 11, false),
            ('other-a', 'other-draft', NULL, 'Twin', 1, false);
        `);
        await exec(
          `INSERT INTO ${GOALS} (id, commit_id, title, "order") VALUES ('draft-twin', 'draft', 'Twin', 12)`
        );

        await migrateThrough(db, TAG);

        const lineage = Object.fromEntries(
          (await rows(`SELECT id, lineage_id FROM ${GOALS}`)).map((row) => [
            String(row.id),
            String(row.lineage_id),
          ])
        );
        expect(lineage).toEqual({
          a: "a",
          b: "b",
          "dup-1": "dup-1",
          "dup-2": "dup-2",
          gone: "gone",
          "back-old": "back-old",
          back: "back",
          "draft-twin": "draft-twin",
          "other-a": "other-a",
          a1: "a",
          b1: "b",
          dup1: "dup1",
          gone1: "gone",
          back1: "back",
          moved1: "moved1",
          twin1: "twin1",
          twin2: "twin2",
          lonely1: "lonely1",
        });

        await exec(
          `INSERT INTO ${GOALS} (id, commit_id, title, "order") VALUES ('new-1', 'draft', 'New', 20), ('new-2', 'draft', 'New', 21)`
        );
        const fresh = await rows(
          `SELECT lineage_id FROM ${GOALS} WHERE id IN ('new-1', 'new-2')`
        );
        expect(new Set(fresh.map((row) => row.lineage_id)).size).toBe(2);

        await exec(RESTORE_SQL_IN_PR_BODY);

        const columns = await rows(
          `SELECT column_name FROM information_schema.columns WHERE table_name = 'course-video-manager_learning_goal'`
        );
        expect(columns.map((row) => row.column_name)).not.toContain(
          "lineage_id"
        );
        expect(
          (await rows(`SELECT count(*)::int AS n FROM ${GOALS}`))[0]?.n
        ).toBe(20);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
