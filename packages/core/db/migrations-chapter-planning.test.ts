import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { describe, expect, it } from "vitest";
import {
  MIGRATIONS_FOLDER,
  MIGRATION_TIMEOUT_MS,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

describe("the Chapter-based planning expand", () => {
  it(
    "0061 expands the schema for Chapter-based planning, keeping every existing row",
    async () => {
      const { close, db } = await migrateUpTo("0061_chapter_planning_expand");

      await db.execute(sql`SET session_replication_role = replica`);
      await db.execute(sql`
        INSERT INTO "course-video-manager_video" (id, lineage_id, title, original_footage_path, script)
        VALUES ('v', 'l', 'Video', '', 'An old script');
        INSERT INTO "course-video-manager_chapter" (id, video_id, name, "order")
        VALUES ('ch', 'v', 'Intro', 'a0');
        INSERT INTO "course-video-manager_clip_mockup" (id, video_id, line, image_path, "order")
        VALUES ('m', 'v', 'Line', 'a.png', 'a0');
        INSERT INTO "course-video-manager_clip_mockup_chapter" (id, video_id, name, "order")
        VALUES ('mc', 'v', 'Part', 'a1');
        INSERT INTO "course-video-manager_clip_mockup_comment" (id, video_id, clip_mockup_id, body)
        VALUES ('on-mockup', 'v', 'm', 'A');
        INSERT INTO "course-video-manager_clip_mockup_comment" (id, video_id, clip_mockup_chapter_id, body)
        VALUES ('on-divider', 'v', 'mc', 'B');
        INSERT INTO "course-video-manager_learning_goal" (id, section_id, title, "order")
        VALUES ('g', 's', 'Goal', 1)
      `);
      await db.execute(sql`SET session_replication_role = DEFAULT`);

      await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });

      const rows = async (query: string) =>
        (await db.execute(sql.raw(query))).rows;
      expect(
        await rows(
          `SELECT setup_instructions, script FROM "course-video-manager_video"`
        )
      ).toEqual([{ setup_instructions: null, script: "An old script" }]);
      expect(
        await rows(`SELECT name, rev FROM "course-video-manager_chapter"`)
      ).toEqual([{ name: "Intro", rev: 0 }]);
      expect(
        await rows(`SELECT chapter_id FROM "course-video-manager_clip_mockup"`)
      ).toEqual([{ chapter_id: null }]);
      expect(
        await rows(
          `SELECT id, clip_mockup_id, clip_mockup_chapter_id, chapter_id FROM "course-video-manager_clip_mockup_comment" ORDER BY id`
        )
      ).toEqual([
        {
          id: "on-divider",
          clip_mockup_id: null,
          clip_mockup_chapter_id: "mc",
          chapter_id: null,
        },
        {
          id: "on-mockup",
          clip_mockup_id: "m",
          clip_mockup_chapter_id: null,
          chapter_id: null,
        },
      ]);

      await db.execute(sql`
        UPDATE "course-video-manager_clip_mockup" SET chapter_id = 'ch' WHERE id = 'm';
        INSERT INTO "course-video-manager_clip_mockup_comment" (id, video_id, chapter_id, body)
        VALUES ('on-chapter', 'v', 'ch', 'C');
        INSERT INTO "course-video-manager_chapter_learning_goal" (chapter_id, learning_goal_id)
        VALUES ('ch', 'g')
      `);
      await expect(
        db.execute(
          sql`UPDATE "course-video-manager_clip_mockup" SET chapter_id = 'missing' WHERE id = 'm'`
        )
      ).rejects.toThrow();
      await expect(
        db.execute(sql`
          INSERT INTO "course-video-manager_chapter_learning_goal" (chapter_id, learning_goal_id)
          VALUES ('ch', 'g')
        `)
      ).rejects.toThrow();

      await expect(
        db.execute(sql`
          INSERT INTO "course-video-manager_clip_mockup_comment" (id, video_id, body)
          VALUES ('orphan', 'v', 'D')
        `)
      ).rejects.toThrow();
      await expect(
        db.execute(sql`
          INSERT INTO "course-video-manager_clip_mockup_comment" (id, video_id, clip_mockup_id, chapter_id, body)
          VALUES ('two', 'v', 'm', 'ch', 'E')
        `)
      ).rejects.toThrow();

      await db.execute(
        sql`DELETE FROM "course-video-manager_chapter" WHERE id = 'ch'`
      );
      expect(
        await rows(
          `SELECT id, chapter_id FROM "course-video-manager_clip_mockup"`
        )
      ).toEqual([{ id: "m", chapter_id: null }]);
      expect(
        await rows(
          `SELECT id FROM "course-video-manager_clip_mockup_comment" ORDER BY id`
        )
      ).toEqual([{ id: "on-divider" }, { id: "on-mockup" }]);
      expect(
        await rows(`SELECT * FROM "course-video-manager_chapter_learning_goal"`)
      ).toEqual([]);

      await close();
    },
    MIGRATION_TIMEOUT_MS
  );
});
