import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0072_active_time_route";
const SPANS = `"course-video-manager_active_time_span"`;

const RESTORE_SQL_IN_PR_BODY = `
ALTER TABLE "course-video-manager_active_time_span" DROP COLUMN "route";
`;

describe(`${TAG} lets a span name its route`, () => {
  it(
    "keeps every older span with no route, takes a span with one or none, is a no-op the second time, and is undone by the restore SQL in its PR",
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      const insertSpan = (columns: string, values: string) =>
        exec(`
          INSERT INTO ${SPANS} (id, activity, started_at, ended_at${columns})
          VALUES (gen_random_uuid(), 'planning', '2026-12-10T10:00Z', '2026-12-10T10:01Z'${values})
        `);
      const count = async () =>
        (await rows(`SELECT count(*)::int AS spans FROM ${SPANS}`))[0]?.spans;
      try {
        await insertSpan("", "");
        await insertSpan("", "");

        await migrateThrough(db, TAG);

        expect(await rows(`SELECT route FROM ${SPANS}`)).toEqual([
          { route: null },
          { route: null },
        ]);
        await insertSpan(", route", ", '/courses/:courseId'");
        await insertSpan("", "");
        await expect(
          insertSpan(", route", `, '/${"x".repeat(255)}'`)
        ).rejects.toThrow();

        await migrateThrough(db, TAG);
        expect(await count()).toBe(4);

        await exec(RESTORE_SQL_IN_PR_BODY);

        expect(await count()).toBe(4);
        await expect(
          insertSpan(", route", ", '/courses/:courseId'")
        ).rejects.toThrow();
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
