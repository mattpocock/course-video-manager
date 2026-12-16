import { sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  MIGRATIONS_FOLDER,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0076_planning_placement";
const table = (name: string) => `"course-video-manager_${name}"`;

const RESTORE_SQL_IN_PR_BODY = `
DROP TABLE "course-video-manager_planning_placement";
`;

const LEGACY_CANVAS = join(
  import.meta.dirname,
  "../../../apps/local/app/features/planning-diagram/legacy-fixtures/canvas.json"
);

const Doc = Schema.Struct({
  store: Schema.Record({
    key: Schema.String,
    value: Schema.Struct(
      {
        props: Schema.optional(
          Schema.Record({ key: Schema.String, value: Schema.Unknown })
        ),
      },
      Schema.Record({ key: Schema.String, value: Schema.Unknown })
    ),
  }),
  schema: Schema.Unknown,
});
type Doc = Schema.Schema.Type<typeof Doc>;

const legacyDocument = () =>
  Schema.decodeUnknownSync(Doc)(
    JSON.parse(readFileSync(LEGACY_CANVAS, "utf-8"))
  );

const record = (store: Doc["store"], id: string) => {
  const found = store[id];
  if (!found) throw new Error(`no ${id} in the fixture`);
  return found;
};

const GOAL_A = "5e0f9a8b-2222-4ccc-9ddd-00000000000a";
const GOAL_B = "5e0f9a8b-2222-4ccc-9ddd-00000000000b";
const GOAL_C = "5e0f9a8b-2222-4ccc-9ddd-00000000000c";
const GOAL_D = "5e0f9a8b-2222-4ccc-9ddd-00000000000d";

const lessonBox = (id: string, lessonId: string, at: [number, number]) => ({
  id,
  typeName: "shape",
  type: "cvm-lesson",
  parentId: "page:page",
  index: "a0",
  x: at[0],
  y: at[1],
  rotation: 0,
  isLocked: false,
  opacity: 1,
  meta: {},
  props: {
    lessonId,
    seenTitle: "Synthetic Lesson",
    sectionId: "s",
    w: 560,
    h: 320,
  },
});

function courseDocument(): Doc {
  const doc = legacyDocument();
  const template = record(doc.store, "shape:3NtQS1xRFyS2W2ENzyW1y");
  const goalBox = (id: string, goalId: string, x: number) => ({
    ...template,
    id,
    x,
    y: 900,
    props: { ...template.props, goalId },
  });
  return {
    ...doc,
    store: {
      ...doc.store,
      "shape:lesson-box": lessonBox("shape:lesson-box", "l", [-50, -40]),
      "shape:archived-a": goalBox("shape:archived-a", "a-archived", 5000),
      "shape:a0-before-live": goalBox(
        "shape:a0-before-live",
        "a-archived",
        6000
      ),
      "shape:theirs": goalBox("shape:theirs", "other-goal", 7000),
      "shape:grouped": {
        ...goalBox("shape:grouped", "e", 8000),
        parentId: "shape:some-frame",
      },
      "document:document": {
        ...record(doc.store, "document:document"),
        meta: {
          sectionColours: {
            s: "violet",
            "s-archived": "pink",
            "other-s": "green",
            gone: "blue",
          },
        },
      },
    },
  };
}

const SEED = `
  INSERT INTO ${table("course")} (id, name) VALUES ('course', 'Course'), ('other', 'Other'), ('blank', 'Blank');
  INSERT INTO ${table("commit")} (id, course_id, name, state) VALUES
    ('draft', 'course', '', 'draft'),
    ('v1', 'course', 'v1', 'none'),
    ('other-draft', 'other', '', 'draft');
  INSERT INTO ${table("section")} (id, commit_id, lineage_id, title, "order", archived_at) VALUES
    ('s', 'draft', 'section-lineage', '01', 1, NULL),
    ('s-archived', 'draft', 'archived-section-lineage', '02', 2, '2026-12-01T00:00:00Z'),
    ('s1', 'v1', 'section-lineage', '01', 1, NULL),
    ('other-s', 'other-draft', 'other-section-lineage', '01', 1, NULL);
  INSERT INTO ${table("lesson")} (id, section_id, lineage_id, title, "order") VALUES
    ('l', 's', 'lesson-lineage', '01.01', 1);
  INSERT INTO ${table("learning_goal")} (id, commit_id, lesson_id, section_id, lineage_id, title, "order", archived) VALUES
    ('${GOAL_A}', 'draft', 'l', 's', 'goal-a', 'A', 1, false),
    ('${GOAL_B}', 'draft', 'l', 's', 'goal-b', 'B', 2, false),
    ('${GOAL_C}', 'draft', NULL, NULL, 'goal-c', 'C', 3, false),
    ('${GOAL_D}', 'draft', NULL, NULL, 'goal-d', 'D', 4, true),
    ('a-archived', 'draft', NULL, NULL, 'goal-a', 'A', 5, true),
    ('e', 'draft', NULL, NULL, 'goal-e', 'E', 6, false),
    ('other-goal', 'other-draft', NULL, NULL, 'other-goal-lineage', 'O', 1, false);
`;

const placements = async (rows: (q: string) => Promise<unknown[]>) =>
  rows(
    `SELECT course_id, kind, lineage_id, x, y, w, h, colour FROM ${table("planning_placement")} ORDER BY course_id, kind, lineage_id`
  );

const box = (
  lineage: string,
  kind: "goal" | "lesson",
  x: number,
  y: number,
  w: number,
  h: number
) => ({
  course_id: "course",
  kind,
  lineage_id: lineage,
  x,
  y,
  w,
  h,
  colour: null,
});

const EXPECTED = [
  box("goal-a", "goal", 0, 0, 260, 112),
  box("goal-b", "goal", 0, 140, 260, 112),
  box("goal-c", "goal", 0, 280, 260, 112),
  box("goal-d", "goal", 0, 420, 260, 112),
  box("lesson-lineage", "lesson", -50, -40, 560, 320),
  {
    course_id: "course",
    kind: "section",
    lineage_id: "archived-section-lineage",
    x: null,
    y: null,
    w: null,
    h: null,
    colour: "pink",
  },
  {
    course_id: "course",
    kind: "section",
    lineage_id: "section-lineage",
    x: null,
    y: null,
    w: null,
    h: null,
    colour: "violet",
  },
];

describe("Placements", () => {
  it(
    `${TAG} gives every goal and Lesson box of every stored document a Placement by its row's Lineage, carries Section colours, runs twice as a no-op, and is undone by the restore SQL in its PR`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      try {
        await exec(SEED);
        await db.execute(
          sql`INSERT INTO "course-video-manager_planning_diagram" (id, course_id, document, rev) VALUES ('pd', 'course', ${JSON.stringify(courseDocument())}::jsonb, 830), ('pd-blank', 'blank', ${JSON.stringify({ store: {}, schema: {} })}::jsonb, 1)`
        );
        const documentsBefore = await rows(
          `SELECT id, document::text AS document, rev FROM ${table("planning_diagram")} ORDER BY id`
        );

        await migrateThrough(db, TAG);

        expect(await placements(rows)).toEqual(EXPECTED);
        expect(
          await rows(
            `SELECT id, document::text AS document, rev FROM ${table("planning_diagram")} ORDER BY id`
          )
        ).toEqual(documentsBefore);

        const statements = readFileSync(
          join(MIGRATIONS_FOLDER, `${TAG}.sql`),
          "utf-8"
        ).split("--> statement-breakpoint");
        for (const statement of statements) await exec(statement);
        expect(await placements(rows)).toEqual(EXPECTED);

        await exec(RESTORE_SQL_IN_PR_BODY);
        expect(
          await rows(
            `SELECT to_regclass('public.${table("planning_placement")}') AS placement_table`
          )
        ).toEqual([{ placement_table: null }]);
        expect(
          await rows(
            `SELECT id, document::text AS document, rev FROM ${table("planning_diagram")} ORDER BY id`
          )
        ).toEqual(documentsBefore);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );

  it(
    `${TAG} refuses an unknown kind and a goal or Lesson box with no geometry, and goes with its Course`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      try {
        await exec(SEED);
        await migrateThrough(db, TAG);
        const insert = (values: string) =>
          exec(
            `INSERT INTO ${table("planning_placement")} (course_id, kind, lineage_id, x, y, w, h, colour) VALUES ${values}`
          );
        await expect(
          insert(`('course', 'video', 'v', 0, 0, 1, 1, NULL)`)
        ).rejects.toThrow();
        await expect(
          insert(`('course', 'goal', 'g', NULL, NULL, NULL, NULL, NULL)`)
        ).rejects.toThrow();
        await insert(
          `('course', 'section', 's', NULL, NULL, NULL, NULL, 'blue')`
        );
        await insert(`('other', 'goal', 'g', 1, 2, 3, 4, NULL)`);
        await exec(`DELETE FROM ${table("course")} WHERE id = 'other'`);
        expect(
          (await exec(`SELECT course_id FROM ${table("planning_placement")}`))
            .rows
        ).toEqual([{ course_id: "course" }]);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
