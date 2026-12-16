import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0071_drop_deliverables";

const RESTORE_SQL_IN_PR_BODY = `
CREATE TABLE "course-video-manager_deliverable" (
  "id" varchar(255) PRIMARY KEY NOT NULL,
  "title" text NOT NULL,
  "notes" text,
  "date" date NOT NULL,
  "status" text DEFAULT 'planned' NOT NULL,
  "archived" boolean DEFAULT false NOT NULL,
  "rev" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE "course-video-manager_deliverable_course" (
  "deliverable_id" varchar(255) NOT NULL,
  "course_id" varchar(255) NOT NULL,
  CONSTRAINT "course-video-manager_deliverable_course_deliverable_id_course_id_pk" PRIMARY KEY("deliverable_id","course_id")
);
CREATE TABLE "course-video-manager_deliverable_pitch" (
  "deliverable_id" varchar(255) NOT NULL,
  "pitch_id" varchar(255) NOT NULL,
  CONSTRAINT "course-video-manager_deliverable_pitch_deliverable_id_pitch_id_pk" PRIMARY KEY("deliverable_id","pitch_id")
);
ALTER TABLE "course-video-manager_deliverable_course" ADD CONSTRAINT "course-video-manager_deliverable_course_deliverable_id_course-video-manager_deliverable_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "public"."course-video-manager_deliverable"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "course-video-manager_deliverable_course" ADD CONSTRAINT "course-video-manager_deliverable_course_course_id_course-video-manager_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course-video-manager_course"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "course-video-manager_deliverable_pitch" ADD CONSTRAINT "course-video-manager_deliverable_pitch_deliverable_id_course-video-manager_deliverable_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "public"."course-video-manager_deliverable"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "course-video-manager_deliverable_pitch" ADD CONSTRAINT "course-video-manager_deliverable_pitch_pitch_id_course-video-manager_pitch_id_fk" FOREIGN KEY ("pitch_id") REFERENCES "public"."course-video-manager_pitch"("id") ON DELETE cascade ON UPDATE no action;
`;

const DELIVERABLE_TABLES = [
  "course-video-manager_deliverable",
  "course-video-manager_deliverable_course",
  "course-video-manager_deliverable_pitch",
];

describe(`${TAG} drops the Deliverable tables`, () => {
  it(
    "drops the Deliverables and their links, keeps every Course and Pitch, is a no-op the second time, and the restore SQL in its PR brings the tables back with their links",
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
      const seedLinkedDeliverable = async (id: string) => {
        await exec(
          `INSERT INTO "course-video-manager_deliverable" (id, title, date) VALUES ('${id}', 'D', '2026-12-01')`
        );
        await exec(
          `INSERT INTO "course-video-manager_deliverable_course" (deliverable_id, course_id) VALUES ('${id}', 'c')`
        );
        await exec(
          `INSERT INTO "course-video-manager_deliverable_pitch" (deliverable_id, pitch_id) VALUES ('${id}', 'p')`
        );
      };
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
        await seedLinkedDeliverable("d1");
        expect(await tables()).toEqual(DELIVERABLE_TABLES);

        await migrateThrough(db, TAG);

        expect(await tables()).toEqual([]);
        expect(await counts()).toEqual({ courses: 1, pitches: 1 });

        await migrateThrough(db, TAG);
        expect(await tables()).toEqual([]);

        await exec(RESTORE_SQL_IN_PR_BODY);

        expect(await tables()).toEqual(DELIVERABLE_TABLES);
        await seedLinkedDeliverable("d2");
        await exec(`DELETE FROM "course-video-manager_deliverable"`);
        expect(
          await rows(
            `SELECT count(*)::int AS links FROM "course-video-manager_deliverable_course"`
          )
        ).toEqual([{ links: 0 }]);
        expect(await counts()).toEqual({ courses: 1, pitches: 1 });
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
