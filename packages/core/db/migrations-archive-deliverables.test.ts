import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0080_archive_deliverables";

const RESTORE_SQL_IN_PR_BODY = `
ALTER TABLE "course-video-manager_deliverable_archive" RENAME CONSTRAINT "course-video-manager_deliverable_archive_pkey" TO "course-video-manager_deliverable_pkey";
ALTER TABLE "course-video-manager_deliverable_course_archive" RENAME CONSTRAINT "course-video-manager_deliverable_course_archive_pkey" TO "course-video-manager_deliverable_course_deliverable_id_course_i";
ALTER TABLE "course-video-manager_deliverable_pitch_archive" RENAME CONSTRAINT "course-video-manager_deliverable_pitch_archive_pkey" TO "course-video-manager_deliverable_pitch_deliverable_id_pitch_id_";
ALTER TABLE "course-video-manager_deliverable_archive" RENAME TO "course-video-manager_deliverable";
ALTER TABLE "course-video-manager_deliverable_course_archive" RENAME TO "course-video-manager_deliverable_course";
ALTER TABLE "course-video-manager_deliverable_pitch_archive" RENAME TO "course-video-manager_deliverable_pitch";
`;

const LIVE = [
  "course-video-manager_deliverable",
  "course-video-manager_deliverable_course",
  "course-video-manager_deliverable_pitch",
];
const ARCHIVE = LIVE.map((table) => `${table}_archive`);
const PRIMARY_KEYS = [
  "course-video-manager_deliverable_course_deliverable_id_course_i",
  "course-video-manager_deliverable_pitch_deliverable_id_pitch_id_",
  "course-video-manager_deliverable_pkey",
];

describe(`${TAG} archives the Deliverable tables`, () => {
  it(
    "renames the Deliverables and their links to archive tables with every row, frees the old names, keeps every Course and Pitch, is a no-op the second time, and the restore SQL in its PR renames them back unchanged",
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      const tables = async () =>
        (
          await rows(
            `SELECT table_name FROM information_schema.tables WHERE table_name LIKE 'course-video-manager_deliverable%' ORDER BY table_name`
          )
        ).map((row) => row.table_name);
      const primaryKeys = async () =>
        (
          await rows(
            `SELECT conname FROM pg_constraint WHERE contype = 'p' AND conrelid::regclass::text LIKE '%deliverable%' ORDER BY conname`
          )
        ).map((row) => row.conname);
      const checksums = async (names: string[]) =>
        Promise.all(
          names.map(
            async (name) =>
              (
                await rows(
                  `SELECT count(*)::int AS n, md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS sum FROM "${name}" t`
                )
              )[0]
          )
        );
      const counts = async () =>
        (
          await rows(`
            SELECT (SELECT count(*)::int FROM "course-video-manager_course") AS courses,
                   (SELECT count(*)::int FROM "course-video-manager_pitch") AS pitches
          `)
        )[0];
      try {
        await exec(
          `INSERT INTO "course-video-manager_course" (id, name, slug) VALUES ('c', 'C', 'c')`
        );
        await exec(
          `INSERT INTO "course-video-manager_pitch" (id, title) VALUES ('p', 'P')`
        );
        for (const id of ["d1", "d2"]) {
          await exec(
            `INSERT INTO "course-video-manager_deliverable" (id, title, date, notes) VALUES ('${id}', 'D ${id}', '2026-12-01', 'n')`
          );
          await exec(
            `INSERT INTO "course-video-manager_deliverable_course" (deliverable_id, course_id) VALUES ('${id}', 'c')`
          );
          await exec(
            `INSERT INTO "course-video-manager_deliverable_pitch" (deliverable_id, pitch_id) VALUES ('${id}', 'p')`
          );
        }
        const before = await checksums(LIVE);
        expect(before.map((c) => c?.n)).toEqual([2, 2, 2]);

        await migrateThrough(db, TAG);

        expect(await tables()).toEqual(ARCHIVE);
        expect(await checksums(ARCHIVE)).toEqual(before);
        expect(await counts()).toEqual({ courses: 1, pitches: 1 });
        expect(await primaryKeys()).toEqual(
          ARCHIVE.map((t) => `${t}_pkey`).sort()
        );
        await exec(
          `CREATE TABLE "course-video-manager_deliverable" (id varchar(255) PRIMARY KEY)`
        );
        await exec(`DROP TABLE "course-video-manager_deliverable"`);

        await migrateThrough(db, TAG);
        expect(await tables()).toEqual(ARCHIVE);

        await exec(RESTORE_SQL_IN_PR_BODY);

        expect(await tables()).toEqual(LIVE);
        expect(await primaryKeys()).toEqual(PRIMARY_KEYS);
        expect(await checksums(LIVE)).toEqual(before);
        await exec(
          `DELETE FROM "course-video-manager_deliverable" WHERE id = 'd1'`
        );
        expect(
          await rows(
            `SELECT count(*)::int AS links FROM "course-video-manager_deliverable_course"`
          )
        ).toEqual([{ links: 1 }]);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
