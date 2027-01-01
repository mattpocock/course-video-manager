import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";
import { COMMIT_MESSAGE_TRIGGER_SQL } from "./schema-branch-sql.js";

const TAG = "0094_commit_message";
const COMMIT = `"course-video-manager_commit"`;

const MIGRATION_SQL = readFileSync(
  join(import.meta.dirname, `migrations/${TAG}.sql`),
  "utf-8"
);

const RESTORE_SQL_IN_PR_BODY = readFileSync(
  join(import.meta.dirname, `restore/${TAG}.restore.sql`),
  "utf-8"
);

const SEED = `
  INSERT INTO "course-video-manager_course" (id, name) VALUES ('course', 'Course');
  INSERT INTO ${COMMIT} (id, course_id, name, description, state, created_at) VALUES
    ('c1', 'course', 'One', '', 'committed', '2026-12-02T00:00:00Z'),
    ('c2', 'course', 'Two', 'Split the intro.
Then tidy.', 'published', '2026-12-03T00:00:00Z');
`;

const EVERY_COMMIT = `
  SELECT md5(string_agg(concat_ws('|', id, course_id, name, description, state, has_changes, created_at, made_by_id, made_by_backfilled, branch_id), ',' ORDER BY id)) AS checksum,
         count(*)::int AS commits
  FROM ${COMMIT}
`;

const messages = `SELECT id, message FROM ${COMMIT} ORDER BY id`;

const messageColumn = `
  SELECT column_name FROM information_schema.columns
  WHERE table_name = 'course-video-manager_commit' AND column_name = 'message'
`;

describe(`${TAG} gives every Commit a message`, () => {
  it(
    "fills each message from the name and description, changes nothing else, fills an old writer's Commit, is a no-op run again, and is undone by the restore SQL",
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      try {
        await exec(SEED);
        const before = await rows(EVERY_COMMIT);

        await migrateThrough(db, TAG);

        expect(await rows(EVERY_COMMIT)).toEqual(before);
        expect(await rows(messages)).toEqual([
          { id: "c1", message: "One" },
          { id: "c2", message: "Two\n\nSplit the intro.\nThen tidy." },
        ]);

        await exec(
          `INSERT INTO ${COMMIT} (id, course_id, name, description, state) VALUES ('old', 'course', 'Old writer', 'No message', 'committed')`
        );
        await exec(
          `INSERT INTO ${COMMIT} (id, course_id, name, description, message, state) VALUES ('new', 'course', 'New', '', 'New

Its own words', 'committed')`
        );
        expect(await rows(messages)).toEqual([
          { id: "c1", message: "One" },
          { id: "c2", message: "Two\n\nSplit the intro.\nThen tidy." },
          { id: "new", message: "New\n\nIts own words" },
          { id: "old", message: "Old writer\n\nNo message" },
        ]);

        const after = await rows(EVERY_COMMIT);
        const afterMessages = await rows(messages);
        await exec(MIGRATION_SQL);
        expect(await rows(EVERY_COMMIT)).toEqual(after);
        expect(await rows(messages)).toEqual(afterMessages);

        await exec(RESTORE_SQL_IN_PR_BODY);
        expect(await rows(EVERY_COMMIT)).toEqual(after);
        expect(await rows(messageColumn)).toEqual([]);
        expect(
          await rows(
            `SELECT count(*)::int AS n FROM "drizzle"."__drizzle_migrations" WHERE created_at = 1798826863859`
          )
        ).toEqual([{ n: 0 }]);
        await exec(
          `INSERT INTO ${COMMIT} (id, course_id, name, state) VALUES ('restored', 'course', 'After restore', 'committed')`
        );

        await migrateThrough(db, TAG);
        expect(await rows(messageColumn)).toEqual([{ column_name: "message" }]);
        expect(
          await rows(`SELECT message FROM ${COMMIT} WHERE id = 'restored'`)
        ).toEqual([{ message: "After restore" }]);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );

  it("installs the trigger the test template installs, statement for statement", () => {
    const statements = MIGRATION_SQL.split("--> statement-breakpoint")
      .map((statement) => statement.replace(/^(--.*\n)+/, "").trim())
      .map((statement) => statement.replace(/;$/, ""));
    expect(statements.slice(2)).toEqual([...COMMIT_MESSAGE_TRIGGER_SQL]);
  });
});
