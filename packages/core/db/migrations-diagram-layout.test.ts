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

const TAG = "0084_planning_scribbles";
const table = (name: string) => `"course-video-manager_${name}"`;

const RESTORE_SQL_IN_PR_BODY = `
UPDATE "course-video-manager_planning_placement" p
SET "x" = (d."legacy_placements"->p."lineage_id"->>'x')::double precision,
  "y" = (d."legacy_placements"->p."lineage_id"->>'y')::double precision
FROM "course-video-manager_planning_diagram" d
WHERE d."course_id" = p."course_id" AND p."kind" = 'goal'
  AND d."legacy_placements" ? p."lineage_id";
UPDATE "course-video-manager_planning_diagram"
SET "document" = "legacy_document", "rev" = "rev" + 1,
  "updated_at" = CURRENT_TIMESTAMP
WHERE "legacy_document" IS NOT NULL
  AND "document" IS DISTINCT FROM "legacy_document";
ALTER TABLE "course-video-manager_planning_diagram"
  DROP COLUMN "legacy_document", DROP COLUMN "legacy_placements";
`;

const LEGACY_CANVAS = join(
  import.meta.dirname,
  "../../../apps/local/app/features/planning-diagram/legacy-fixtures/canvas.json"
);

type Store = Record<string, Record<string, unknown>>;

const isStore = (value: unknown): value is Store =>
  typeof value === "object" && value !== null;

const legacyDocument = (): { store: Store; schema: unknown } => {
  const parsed: unknown = JSON.parse(readFileSync(LEGACY_CANVAS, "utf-8"));
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("store" in parsed) ||
    !isStore(parsed.store) ||
    !("schema" in parsed)
  )
    throw new Error("the legacy fixture is not a tldraw document");
  return { store: parsed.store, schema: parsed.schema };
};

const GOAL_A = "5e0f9a8b-2222-4ccc-9ddd-00000000000a";
const GOAL_B = "5e0f9a8b-2222-4ccc-9ddd-00000000000b";
const GOAL_C = "5e0f9a8b-2222-4ccc-9ddd-00000000000c";
const GOAL_D = "5e0f9a8b-2222-4ccc-9ddd-00000000000d";
const GOAL_A_BOX = "shape:T42oN7p3Ir86Ewv1mBQnM";

const GOAL_ARROWS = [
  "shape:MHeGyiCTC3cyGAOFV_JXj",
  "shape:MtKSK-5uOK5_Lb6-RSuuz",
  "shape:GMjYQ3dKOrzhbPKLg-Qow",
  "shape:P2PV1l0zVm4CJzzG9h6aA",
];

const shape = (
  id: string,
  type: string,
  at: { x: number; y: number; parentId?: string },
  props: Record<string, unknown> = {}
) => ({
  id,
  typeName: "shape",
  type,
  parentId: at.parentId ?? "page:page",
  index: "a9",
  x: at.x,
  y: at.y,
  rotation: 0,
  isLocked: false,
  opacity: 1,
  meta: {},
  props,
});

const arrowBinding = (
  id: string,
  fromId: string,
  toId: string,
  terminal: "start" | "end"
) => ({
  id,
  typeName: "binding",
  type: "arrow",
  fromId,
  toId,
  meta: {},
  props: {
    terminal,
    isPrecise: false,
    isExact: false,
    normalizedAnchor: { x: 0.5, y: 0.5 },
    snap: "none",
  },
});

function storedDocumentWithBoxesNotesAndSessionMeta() {
  const doc = legacyDocument();
  const goalBox = doc.store["shape:3NtQS1xRFyS2W2ENzyW1y"] ?? {};
  const goalProps: unknown = goalBox["props"];
  return {
    ...doc,
    store: {
      ...doc.store,
      "shape:lesson-box": shape(
        "shape:lesson-box",
        "cvm-lesson",
        { x: -50, y: -40 },
        { lessonId: "l", seenTitle: "L", sectionId: "s", w: 560, h: 320 }
      ),
      "shape:child-goal": {
        ...goalBox,
        id: "shape:child-goal",
        parentId: "shape:lesson-box",
        x: 24,
        y: 72,
        props: { ...(isStore(goalProps) ? goalProps : {}), goalId: "f" },
      },
      "shape:sticky": shape(
        "shape:sticky",
        "note",
        { x: 10.5, y: 12, parentId: "shape:lesson-box" },
        { color: "yellow" }
      ),
      "shape:rect": shape(
        "shape:rect",
        "geo",
        { x: 900, y: 900 },
        { geo: "rectangle", w: 100, h: 80 }
      ),
      "shape:goal-to-note": shape(
        "shape:goal-to-note",
        "arrow",
        { x: 130, y: 56 },
        { start: { x: 0, y: 0 }, end: { x: -530, y: -256 } }
      ),
      "binding:gn-start": arrowBinding(
        "binding:gn-start",
        "shape:goal-to-note",
        GOAL_A_BOX,
        "start"
      ),
      "binding:gn-end": arrowBinding(
        "binding:gn-end",
        "shape:goal-to-note",
        "shape:note-1",
        "end"
      ),
      "document:document": {
        ...doc.store["document:document"],
        meta: {
          trayDeletion: { step: 2, goals: [{ id: GOAL_C, title: "C" }] },
          lessonChanges: { step: 1, goalLessons: [], lessonPriorities: [] },
          sectionColours: { s: "violet" },
          kept: "yes",
        },
      },
    },
  };
}

function scribblesWrittenByHand() {
  const before = storedDocumentWithBoxesNotesAndSessionMeta();
  const store: Store = { ...before.store };
  for (const [id, record] of Object.entries(store)) {
    const typeName = record["typeName"];
    if (
      typeName === "shape" &&
      (record["type"] === "cvm-learning-goal" ||
        record["type"] === "cvm-lesson")
    )
      delete store[id];
    if (
      typeName === "binding" &&
      GOAL_ARROWS.includes(String(record["fromId"]))
    )
      delete store[id];
  }
  for (const arrow of GOAL_ARROWS) delete store[arrow];
  store["shape:sticky"] = {
    ...before.store["shape:sticky"],
    parentId: "page:page",
    x: -39.5,
    y: -28,
  };
  store["binding:gn-start"] = {
    ...before.store["binding:gn-start"],
    toId: "shape:goal-goal-a",
  };
  store["document:document"] = {
    ...before.store["document:document"],
    meta: { kept: "yes" },
  };
  return { ...before, store };
}

const SEED = `
  INSERT INTO ${table("course")} (id, name) VALUES ('course', 'Course'), ('blank', 'Blank');
  INSERT INTO ${table("commit")} (id, course_id, name, state) VALUES
    ('draft', 'course', '', 'draft'),
    ('v1', 'course', 'v1', 'committed');
  INSERT INTO ${table("section")} (id, commit_id, lineage_id, title, "order") VALUES
    ('s', 'draft', 'section-lineage', '01', 1),
    ('s1', 'v1', 'section-lineage', '01', 1);
  INSERT INTO ${table("lesson")} (id, section_id, lineage_id, title, "order") VALUES
    ('l', 's', 'lesson-lineage', '01.01', 1),
    ('l2', 's', 'boxless-lesson-lineage', '01.02', 2),
    ('l1', 's1', 'lesson-lineage', '01.01', 1);
  INSERT INTO ${table("learning_goal")} (id, commit_id, lesson_id, section_id, lineage_id, title, "order", archived) VALUES
    ('${GOAL_A}', 'draft', 'l', 's', 'goal-a', 'A', 1, false),
    ('${GOAL_B}', 'draft', 'l', 's', 'goal-b', 'B', 2, false),
    ('${GOAL_C}', 'draft', NULL, 's', 'goal-c', 'C', 3, false),
    ('${GOAL_D}', 'draft', 'l2', 's', 'goal-d', 'D', 4, false),
    ('f', 'draft', 'l', 's', 'goal-f', 'F', 5, false),
    ('a-in-v1', 'v1', NULL, 's1', 'goal-a', 'A', 1, false);
  INSERT INTO ${table("diagram_layout")} (course_id, kind, lineage_id, x, y, w, h) VALUES
    ('course', 'goal', 'goal-a', 0, 0, 260, 112),
    ('course', 'goal', 'goal-b', 0, 140, 260, 112),
    ('course', 'goal', 'goal-c', 0, 280, 260, 112),
    ('course', 'goal', 'goal-d', 0, 420, 260, 112),
    ('course', 'lesson', 'lesson-lineage', -50, -40, 560, 320);
`;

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

const PLACEMENTS_BEFORE = [
  box("goal-a", "goal", 0, 0, 260, 112),
  box("goal-b", "goal", 0, 140, 260, 112),
  box("goal-c", "goal", 0, 280, 260, 112),
  box("goal-d", "goal", 0, 420, 260, 112),
  box("lesson-lineage", "lesson", -50, -40, 560, 320),
];

const SECTION_COLOUR = {
  course_id: "course",
  kind: "section",
  lineage_id: "section-lineage",
  x: null,
  y: null,
  w: null,
  h: null,
  colour: "violet",
};

const PLACEMENTS_AFTER = [
  box("goal-a", "goal", 50, 40, 260, 112),
  box("goal-b", "goal", 50, 180, 260, 112),
  box("goal-c", "goal", 0, 280, 260, 112),
  box("goal-d", "goal", 0, 420, 260, 112),
  box("goal-f", "goal", 24, 72, 260, 112),
  box("lesson-lineage", "lesson", -50, -40, 560, 320),
  SECTION_COLOUR,
];

describe("The Scribbles", () => {
  it(
    `${TAG} keeps only the free shapes, holds the old document byte for byte, turns page-level goal Placements relative to their Lesson's box, runs twice as a no-op, and is undone by the restore SQL in its PR`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      const diagramLayout = () =>
        rows(
          `SELECT course_id, kind, lineage_id, x, y, w, h, colour FROM ${table("diagram_layout")} ORDER BY course_id, kind, lineage_id`
        );
      const documents = () =>
        rows(
          `SELECT id, document::text AS document, rev FROM ${table("planning_diagram")} ORDER BY id`
        );
      try {
        await exec(SEED);
        await db.execute(
          sql`INSERT INTO "course-video-manager_planning_diagram" (id, course_id, document, rev) VALUES ('pd', 'course', ${JSON.stringify(storedDocumentWithBoxesNotesAndSessionMeta())}::jsonb, 830), ('pd-blank', 'blank', ${JSON.stringify({ store: {}, schema: {} })}::jsonb, 1)`
        );
        const before = await documents();
        expect(await diagramLayout()).toEqual(PLACEMENTS_BEFORE);

        await migrateThrough(db, TAG);

        const after = await rows(
          `SELECT id, document, rev, legacy_document::text AS legacy, legacy_placements FROM ${table("planning_diagram")} ORDER BY id`
        );
        expect(after).toEqual([
          {
            id: "pd",
            document: scribblesWrittenByHand(),
            rev: 831,
            legacy: before[0]?.["document"],
            legacy_placements: {
              "goal-a": { x: 0, y: 0 },
              "goal-b": { x: 0, y: 140 },
            },
          },
          {
            id: "pd-blank",
            document: { store: {}, schema: {} },
            rev: 1,
            legacy: before[1]?.["document"],
            legacy_placements: null,
          },
        ]);
        expect(await diagramLayout()).toEqual(PLACEMENTS_AFTER);

        const migrated = await documents();
        const statements = readFileSync(
          join(MIGRATIONS_FOLDER, `${TAG}.sql`),
          "utf-8"
        ).split("--> statement-breakpoint");
        for (const statement of statements) await exec(statement);
        expect(await documents()).toEqual(migrated);
        expect(await diagramLayout()).toEqual(PLACEMENTS_AFTER);

        await exec(RESTORE_SQL_IN_PR_BODY);
        expect(await documents()).toEqual([
          { ...before[0], rev: 832 },
          before[1],
        ]);
        expect(await diagramLayout()).toEqual([
          ...PLACEMENTS_BEFORE.slice(0, 4),
          box("goal-f", "goal", 24, 72, 260, 112),
          ...PLACEMENTS_BEFORE.slice(4),
          SECTION_COLOUR,
        ]);
        expect(
          await rows(
            `SELECT column_name FROM information_schema.columns WHERE table_name = 'course-video-manager_planning_diagram' AND column_name LIKE 'legacy%'`
          )
        ).toEqual([]);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
