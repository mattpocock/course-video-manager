import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0070_clip_chapter_mockup_thumbnail_lineage";
const table = (name: string) => `"course-video-manager_${name}"`;
const TABLES = ["clip", "chapter", "clip_mockup", "thumbnail"] as const;

const RESTORE_SQL_IN_PR_BODY = `
ALTER TABLE "course-video-manager_clip" DROP COLUMN "lineage_id";
ALTER TABLE "course-video-manager_chapter" DROP COLUMN "lineage_id";
ALTER TABLE "course-video-manager_clip_mockup" DROP COLUMN "lineage_id";
ALTER TABLE "course-video-manager_thumbnail" DROP COLUMN "lineage_id";
`;

const SEED = `
  INSERT INTO ${table("course")} (id, name) VALUES ('course', 'Course'), ('other', 'Other');
  INSERT INTO ${table("commit")} (id, course_id, name, state) VALUES
    ('draft', 'course', '', 'draft'),
    ('v1', 'course', 'v1', 'none'),
    ('other-draft', 'other', '', 'draft'),
    ('other-v1', 'other', 'v1', 'none');
  INSERT INTO ${table("section")} (id, commit_id, lineage_id, title, "order") VALUES
    ('s', 'draft', 'section', '01', 1),
    ('s1', 'v1', 'section', '01', 1),
    ('os', 'other-draft', 'other-section', '01', 1),
    ('os1', 'other-v1', 'other-section', '01', 1);
  INSERT INTO ${table("lesson")} (id, section_id, lineage_id, title, "order") VALUES
    ('l', 's', 'lesson', '01.01', 1),
    ('l1', 's1', 'lesson', '01.01', 1),
    ('ol', 'os', 'other-lesson', '01.01', 1),
    ('ol1', 'os1', 'other-lesson', '01.01', 1);
  INSERT INTO ${table("video")} (id, lesson_id, lineage_id, title, original_footage_path) VALUES
    ('one', 'l', 'video-one', 'One', ''),
    ('two', 'l', 'video-two', 'Two', ''),
    ('one1', 'l1', 'video-one', 'One', ''),
    ('two1', 'l1', 'video-two', 'Two', ''),
    ('other-one', 'ol', 'other-video', 'One', ''),
    ('other-one1', 'ol1', 'other-video', 'One', ''),
    ('short', NULL, 'short', 'Short', '');
`;

const clip = (id: string, video: string, file: string, archived = false) =>
  `('${id}', '${video}', '${file}', 0, 10, '${id}', '', ${archived})`;
const chapter = (id: string, video: string, name: string, archived = false) =>
  `('${id}', '${video}', '${name}', '${id}', ${archived})`;
const mockup = (
  id: string,
  video: string,
  line: string,
  image: string,
  archived = false
) => `('${id}', '${video}', '${line}', '${image}', '${id}', ${archived})`;
const thumbnail = (
  id: string,
  video: string,
  file: string | null,
  archived = false
) =>
  `('${id}', '${video}', '[]', ${file === null ? "NULL" : `'${file}'`}, ${archived ? "now()" : "NULL"})`;

const DRAFT = [
  ["a", "one", "A", false],
  ["dup-1", "one", "Dup", false],
  ["dup-2", "one", "Dup", false],
  ["gone", "one", "Gone", true],
  ["cut", "one", "Cut", true],
  ["back-old", "one", "Back", true],
  ["back", "one", "Back", false],
  ["twin", "one", "Twin", false],
  ["two-a", "two", "A2", false],
  ["other-a", "other-one", "OA", false],
  ["short-a", "short", "A", false],
] as const;
const COMMIT = [
  ["a1", "one1", "A", false, "a"],
  ["dup1", "one1", "Dup", false, "dup1"],
  ["gone1", "one1", "Gone", false, "gone"],
  ["back1", "one1", "Back", false, "back"],
  ["cut1", "one1", "Cut", true, "cut"],
  ["twin1", "one1", "Twin", false, "twin1"],
  ["twin2", "one1", "Twin", false, "twin2"],
  ["moved1", "two1", "A", false, "moved1"],
  ["two-a1", "two1", "A2", false, "two-a"],
  ["lonely1", "one1", "Lonely", false, "lonely1"],
  ["cross1", "other-one1", "A", false, "cross1"],
  ["other-a1", "other-one1", "OA", false, "other-a"],
] as const;

const seedRows: Record<(typeof TABLES)[number], () => string> = {
  clip: () =>
    `INSERT INTO ${table("clip")} (id, video_id, video_filename, source_start_time, source_end_time, "order", text, archived) VALUES ${[
      ...DRAFT.map(([id, video, key, archived]) =>
        clip(id, video, key, archived)
      ),
      ...COMMIT.map(([id, video, key, archived]) =>
        clip(id, video, key, archived)
      ),
      `('same-file-other-range1', 'one1', 'A', 0, 11, 'same-file-other-range1', '', false)`,
    ].join(", ")}`,
  chapter: () =>
    `INSERT INTO ${table("chapter")} (id, video_id, name, "order", archived) VALUES ${[
      ...DRAFT.map(([id, video, key, archived]) =>
        chapter(id, video, key, archived)
      ),
      ...COMMIT.map(([id, video, key, archived]) =>
        chapter(id, video, key, archived)
      ),
    ].join(", ")}`,
  clip_mockup: () =>
    `INSERT INTO ${table("clip_mockup")} (id, video_id, line, image_path, "order", archived) VALUES ${[
      ...DRAFT.map(([id, video, key, archived]) =>
        mockup(id, video, key, `${key}.png`, archived)
      ),
      ...COMMIT.map(([id, video, key, archived]) =>
        mockup(id, video, key, `${key}.png`, archived)
      ),
      mockup("same-line-other-frame1", "one1", "A", "other.png"),
    ].join(", ")}`,
  thumbnail: () =>
    `INSERT INTO ${table("thumbnail")} (id, video_id, layers, file_path, archived_at) VALUES ${[
      ...DRAFT.map(([id, video, key, archived]) =>
        thumbnail(id, video, key, archived)
      ),
      ...COMMIT.map(([id, video, key, archived]) =>
        thumbnail(id, video, key, archived)
      ),
      thumbnail("no-file", "one", null),
      thumbnail("no-file1", "one1", null),
    ].join(", ")}`,
};

const extraExpected: Record<(typeof TABLES)[number], Record<string, string>> = {
  clip: { "same-file-other-range1": "same-file-other-range1" },
  chapter: {},
  clip_mockup: { "same-line-other-frame1": "same-line-other-frame1" },
  thumbnail: { "no-file": "no-file", "no-file1": "no-file1" },
};

describe(`${TAG} gives each Clip, Chapter, Clip Mockup and Thumbnail a lineage`, () => {
  it(
    "makes each Draft row its own lineage, gives a Commit's row its unambiguous Draft row's, fills new rows, and is undone by the restore SQL in its PR",
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      try {
        await exec(SEED);
        for (const name of TABLES) await exec(seedRows[name]());
        const before = await Promise.all(
          TABLES.map(async (name) =>
            rows(`SELECT * FROM ${table(name)} ORDER BY id`)
          )
        );

        await migrateThrough(db, TAG);

        for (const name of TABLES) {
          const lineage = Object.fromEntries(
            (await rows(`SELECT id, lineage_id FROM ${table(name)}`)).map(
              (row) => [String(row.id), String(row.lineage_id)]
            )
          );
          expect(lineage, name).toEqual({
            ...Object.fromEntries(DRAFT.map(([id]) => [id, id])),
            ...Object.fromEntries(
              COMMIT.map(([id, , , , expected]) => [id, expected])
            ),
            ...extraExpected[name],
          });
        }

        await exec(`
          INSERT INTO ${table("clip")} (id, video_id, video_filename, source_start_time, source_end_time, "order", text)
            VALUES ('new-1', 'one', 'New', 0, 1, 'n1', ''), ('new-2', 'one', 'New', 0, 1, 'n2', '');
          INSERT INTO ${table("chapter")} (id, video_id, name, "order") VALUES ('new-1', 'one', 'New', 'n1'), ('new-2', 'one', 'New', 'n2');
          INSERT INTO ${table("clip_mockup")} (id, video_id, line, image_path, "order") VALUES ('new-1', 'one', 'New', 'n.png', 'n1'), ('new-2', 'one', 'New', 'n.png', 'n2');
          INSERT INTO ${table("thumbnail")} (id, video_id, layers) VALUES ('new-1', 'one', '[]'), ('new-2', 'one', '[]');
        `);
        for (const name of TABLES) {
          const fresh = await rows(
            `SELECT lineage_id FROM ${table(name)} WHERE id IN ('new-1', 'new-2')`
          );
          expect(new Set(fresh.map((row) => row.lineage_id)).size, name).toBe(
            2
          );
        }
        await exec(
          TABLES.map(
            (name) =>
              `DELETE FROM ${table(name)} WHERE id IN ('new-1', 'new-2');`
          ).join("\n")
        );

        await exec(RESTORE_SQL_IN_PR_BODY);

        const after = await Promise.all(
          TABLES.map(async (name) =>
            rows(`SELECT * FROM ${table(name)} ORDER BY id`)
          )
        );
        expect(after).toEqual(before);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
