import { sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  MIGRATIONS_FOLDER,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0065_course_role";

describe("the Course Role", () => {
  it(
    `${TAG} adds a nullable role, leaves every Course unclassified, and refuses an unknown role`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      try {
        await db.execute(sql`
          INSERT INTO "course-video-manager_course" (id, name, slug)
          VALUES ('a', 'Course A', 'course-a'), ('b', 'Course B', 'course-b')
        `);

        await migrateThrough(db, TAG);

        const rows = async (query: string) =>
          (await db.execute(sql.raw(query))).rows;
        expect(
          await rows(
            `SELECT id, role FROM "course-video-manager_course" ORDER BY id`
          )
        ).toEqual([
          { id: "a", role: null },
          { id: "b", role: null },
        ]);

        await db.execute(
          sql`UPDATE "course-video-manager_course" SET role = 'revenue' WHERE id = 'a'`
        );
        await db.execute(
          sql`UPDATE "course-video-manager_course" SET role = 'audience' WHERE id = 'b'`
        );
        await db.execute(
          sql`UPDATE "course-video-manager_course" SET role = 'internal' WHERE id = 'b'`
        );
        await db.execute(
          sql`UPDATE "course-video-manager_course" SET role = NULL WHERE id = 'b'`
        );
        await expect(
          db.execute(
            sql`UPDATE "course-video-manager_course" SET role = 'paid' WHERE id = 'a'`
          )
        ).rejects.toThrow();

        const rerunStatements = readFileSync(
          join(MIGRATIONS_FOLDER, `${TAG}.sql`),
          "utf-8"
        ).split("--> statement-breakpoint");
        for (const statement of rerunStatements) {
          await db.execute(sql.raw(statement));
        }
        expect(
          await rows(
            `SELECT id, role FROM "course-video-manager_course" ORDER BY id`
          )
        ).toEqual([
          { id: "a", role: "revenue" },
          { id: "b", role: null },
        ]);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
