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

const TAG = "0090_diagram_layout";
const table = (name: string) => `"course-video-manager_${name}"`;

const RESTORE_SQL_IN_PR_BODY = `
UPDATE "course-video-manager_diagram_layout" p
SET "x" = (d."legacy_layout"->p."lineage_id"->>'x')::double precision,
  "y" = (d."legacy_layout"->p."lineage_id"->>'y')::double precision
FROM "course-video-manager_planning_diagram" d
WHERE d."course_id" = p."course_id" AND p."kind" = 'goal'
  AND d."legacy_layout" ? p."lineage_id";
DELETE FROM "course-video-manager_diagram_layout" WHERE "kind" = 'bend';
ALTER TABLE "course-video-manager_diagram_layout"
  DROP CONSTRAINT "diagram_layout_kind_valid",
  DROP CONSTRAINT "diagram_layout_box_has_geometry",
  DROP CONSTRAINT "diagram_layout_bend_has_look",
  DROP CONSTRAINT "course-video-manager_diagram_layout_course_id_kind_lineage_id_dependent_lineage_id_pk";
ALTER TABLE "course-video-manager_diagram_layout"
  DROP COLUMN "dependent_lineage_id", DROP COLUMN "look";
ALTER TABLE "course-video-manager_diagram_layout"
  RENAME TO "course-video-manager_planning_placement";
ALTER TABLE "course-video-manager_planning_placement"
  RENAME CONSTRAINT "course-video-manager_diagram_layout_course_id_course-video-manager_course_id_fk"
  TO "course-video-manager_planning_placement_course_id_course-video-manager_course_id_fk";
ALTER TABLE "course-video-manager_planning_placement"
  ADD CONSTRAINT "course-video-manager_planning_placement_course_id_kind_lineage_id_pk"
    PRIMARY KEY ("course_id", "kind", "lineage_id"),
  ADD CONSTRAINT "planning_placement_kind_valid"
    CHECK ("course-video-manager_planning_placement"."kind" IN ('goal', 'lesson', 'section')),
  ADD CONSTRAINT "planning_placement_box_has_geometry"
    CHECK ("course-video-manager_planning_placement"."kind" = 'section' OR ("course-video-manager_planning_placement"."x" IS NOT NULL AND "course-video-manager_planning_placement"."y" IS NOT NULL AND "course-video-manager_planning_placement"."w" IS NOT NULL AND "course-video-manager_planning_placement"."h" IS NOT NULL));
ALTER TABLE "course-video-manager_edit" DROP CONSTRAINT "edit_entity_kind_valid";
ALTER TABLE "course-video-manager_edit" ADD CONSTRAINT "edit_entity_kind_valid" CHECK ("course-video-manager_edit"."entity_kind" IN ('section', 'lesson', 'video', 'clip', 'chapter', 'learning-goal', 'clip-mockup', 'overlay', 'clip-web-link', 'posting-queue-entry', 'commit', 'course-member', 'course', 'pitch', 'diagram', 'diagram-component', 'thumbnail', 'clip-mockup-comment', 'video-file', 'learning-goal-dependency', 'planning-diagram', 'placement', 'branch', 'branch-editor', 'conflict', 'change-request')) NOT VALID;
UPDATE "course-video-manager_planning_diagram"
SET "document" = "legacy_document", "rev" = "rev" + 1,
  "updated_at" = CURRENT_TIMESTAMP
WHERE "legacy_document" IS NOT NULL
  AND "document" IS DISTINCT FROM "legacy_document";
ALTER TABLE "course-video-manager_planning_diagram"
  DROP COLUMN "legacy_document", DROP COLUMN "legacy_layout";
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

const ARROW_A_TO_B = "shape:GMjYQ3dKOrzhbPKLg-Qow";
const ARROW_B_TO_C = "shape:P2PV1l0zVm4CJzzG9h6aA";
const ARROW_C_TO_UNKNOWN = "shape:MtKSK-5uOK5_Lb6-RSuuz";

const withLook = (
  store: Store,
  id: string,
  look: Record<string, unknown>
): Record<string, unknown> => {
  const arrow = store[id] ?? {};
  const props: unknown = arrow["props"];
  return { ...arrow, props: { ...(isStore(props) ? props : {}), ...look } };
};

function storedDocumentWithBoxesNotesAndSessionMeta() {
  const doc = legacyDocument();
  const goalBox = doc.store["shape:3NtQS1xRFyS2W2ENzyW1y"] ?? {};
  const goalProps: unknown = goalBox["props"];
  return {
    ...doc,
    store: {
      ...doc.store,
      [ARROW_A_TO_B]: withLook(doc.store, ARROW_A_TO_B, { bend: 40 }),
      [ARROW_B_TO_C]: withLook(doc.store, ARROW_B_TO_C, { kind: "elbow" }),
      [ARROW_C_TO_UNKNOWN]: withLook(doc.store, ARROW_C_TO_UNKNOWN, {
        bend: -12,
      }),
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

function notesAndDrawingsWrittenByHand() {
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

const FLAT_DOCUMENT = {
  schema: {},
  store: {
    "document:document": {
      id: "document:document",
      typeName: "document",
      gridSize: 10,
      name: "",
      meta: { goalBoxesOnPage: true },
    },
    "page:page": {
      id: "page:page",
      typeName: "page",
      name: "Page 1",
      index: "a1",
      meta: {},
    },
    "shape:lesson-flat-lesson": shape(
      "shape:lesson-flat-lesson",
      "cvm-lesson",
      { x: 100, y: 200 },
      { lessonId: "fl", seenTitle: "FL", sectionId: "fs", w: 400, h: 300 }
    ),
    "shape:goal-flat-goal": shape(
      "shape:goal-flat-goal",
      "cvm-learning-goal",
      { x: 130, y: 260 },
      { goalId: "fg", w: 200, h: 80 }
    ),
    "shape:goal-flat-goal-2": shape(
      "shape:goal-flat-goal-2",
      "cvm-learning-goal",
      { x: 100, y: 200 },
      { goalId: "fg2", w: 200, h: 80 }
    ),
    "shape:flat-arrow": shape(
      "shape:flat-arrow",
      "arrow",
      { x: 0, y: 0 },
      { kind: "elbow", bend: 0, elbowMidPoint: 0.25 }
    ),
    "binding:flat-start": arrowBinding(
      "binding:flat-start",
      "shape:flat-arrow",
      "shape:goal-flat-goal-2",
      "start"
    ),
    "binding:flat-end": arrowBinding(
      "binding:flat-end",
      "shape:flat-arrow",
      "shape:goal-flat-goal",
      "end"
    ),
  },
};

const FLAT_NOTES_AND_DRAWINGS = {
  ...FLAT_DOCUMENT,
  store: {
    "document:document": {
      ...FLAT_DOCUMENT.store["document:document"],
      meta: {},
    },
    "page:page": FLAT_DOCUMENT.store["page:page"],
  },
};

const SEED = `
  INSERT INTO ${table("course")} (id, name) VALUES ('course', 'Course'), ('blank', 'Blank'), ('flat', 'Flat');
  INSERT INTO ${table("commit")} (id, course_id, name, state) VALUES
    ('draft', 'course', '', 'draft'),
    ('flat-draft', 'flat', '', 'draft'),
    ('v1', 'course', 'v1', 'committed');
  INSERT INTO ${table("section")} (id, commit_id, lineage_id, title, "order") VALUES
    ('s', 'draft', 'section-lineage', '01', 1),
    ('s1', 'v1', 'section-lineage', '01', 1),
    ('fs', 'flat-draft', 'flat-section', '01', 1);
  INSERT INTO ${table("lesson")} (id, section_id, lineage_id, title, "order") VALUES
    ('l', 's', 'lesson-lineage', '01.01', 1),
    ('l2', 's', 'boxless-lesson-lineage', '01.02', 2),
    ('l1', 's1', 'lesson-lineage', '01.01', 1),
    ('fl', 'fs', 'flat-lesson', '01.01', 1);
  INSERT INTO ${table("learning_goal")} (id, commit_id, lesson_id, section_id, lineage_id, title, "order", archived) VALUES
    ('${GOAL_A}', 'draft', 'l', 's', 'goal-a', 'A', 1, false),
    ('${GOAL_B}', 'draft', 'l', 's', 'goal-b', 'B', 2, false),
    ('${GOAL_C}', 'draft', NULL, 's', 'goal-c', 'C', 3, false),
    ('${GOAL_D}', 'draft', 'l2', 's', 'goal-d', 'D', 4, false),
    ('f', 'draft', 'l', 's', 'goal-f', 'F', 5, false),
    ('a-in-v1', 'v1', NULL, 's1', 'goal-a', 'A', 1, false),
    ('fg', 'flat-draft', 'fl', 'fs', 'flat-goal', 'FG', 1, false),
    ('fg2', 'flat-draft', 'fl', 'fs', 'flat-goal-2', 'FG2', 2, false);
  INSERT INTO ${table("edit")} (id, user_id, entity_kind, entity_lineage, action) VALUES
    ('edit-box', 'user_matt', 'placement', 'goal-a', 'update'),
    ('edit-lesson', 'user_matt', 'lesson', 'lesson-lineage', 'update');
  INSERT INTO ${table("planning_placement")} (course_id, kind, lineage_id, x, y, w, h) VALUES
    ('course', 'goal', 'goal-a', 0, 0, 260, 112),
    ('course', 'goal', 'goal-b', 0, 140, 260, 112),
    ('course', 'goal', 'goal-c', 0, 280, 260, 112),
    ('course', 'goal', 'goal-d', 0, 420, 260, 112),
    ('course', 'lesson', 'lesson-lineage', -50, -40, 560, 320),
    ('flat', 'goal', 'flat-goal-2', 0, 0, 200, 80);
`;

const box = (
  course: string,
  lineage: string,
  kind: "goal" | "lesson",
  spot: { x: number; y: number; w: number; h: number }
) => ({ course_id: course, kind, lineage_id: lineage, ...spot, colour: null });

const goal = (lineage: string, x: number, y: number) =>
  box("course", lineage, "goal", { x, y, w: 260, h: 112 });

const LESSON_BOX = box("course", "lesson-lineage", "lesson", {
  x: -50,
  y: -40,
  w: 560,
  h: 320,
});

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

const FLAT_GOAL = box("flat", "flat-goal", "goal", {
  x: 30,
  y: 60,
  w: 200,
  h: 80,
});
const FLAT_GOAL_2 = box("flat", "flat-goal-2", "goal", {
  x: 0,
  y: 0,
  w: 200,
  h: 80,
});
const FLAT_LESSON = box("flat", "flat-lesson", "lesson", {
  x: 100,
  y: 200,
  w: 400,
  h: 300,
});

const ROWS_BEFORE = [
  goal("goal-a", 0, 0),
  goal("goal-b", 0, 140),
  goal("goal-c", 0, 280),
  goal("goal-d", 0, 420),
  LESSON_BOX,
  FLAT_GOAL_2,
];

const asLayoutRow = (row: Record<string, unknown>) => ({
  ...row,
  dependent_lineage_id: "",
  look: null,
});

const bend = (
  course: string,
  prerequisite: string,
  dependent: string,
  look: { kind: string; bend: number; elbowMidPoint: number }
) => ({
  course_id: course,
  kind: "bend",
  lineage_id: prerequisite,
  x: null,
  y: null,
  w: null,
  h: null,
  colour: null,
  dependent_lineage_id: dependent,
  look,
});

const ROWS_AFTER = [
  bend("course", "goal-a", "goal-b", {
    kind: "arc",
    bend: 40,
    elbowMidPoint: 0.5,
  }),
  bend("course", "goal-b", "goal-c", {
    kind: "elbow",
    bend: 0,
    elbowMidPoint: 0.5,
  }),
  ...[
    goal("goal-a", 50, 40),
    goal("goal-b", 50, 180),
    goal("goal-c", 0, 280),
    goal("goal-d", 0, 420),
    goal("goal-f", 24, 72),
    LESSON_BOX,
    SECTION_COLOUR,
  ].map(asLayoutRow),
  bend("flat", "flat-goal-2", "flat-goal", {
    kind: "elbow",
    bend: 0,
    elbowMidPoint: 0.25,
  }),
  ...[FLAT_GOAL, FLAT_GOAL_2, FLAT_LESSON].map(asLayoutRow),
];

const ROWS_RESTORED = [
  goal("goal-a", 0, 0),
  goal("goal-b", 0, 140),
  goal("goal-c", 0, 280),
  goal("goal-d", 0, 420),
  goal("goal-f", 24, 72),
  LESSON_BOX,
  SECTION_COLOUR,
  FLAT_GOAL,
  FLAT_GOAL_2,
  FLAT_LESSON,
];

describe("The Diagram Layout", () => {
  it(
    `${TAG} keeps only the notes and drawings, holds the old document byte for byte, copies the goal arrows' bends by Lineage, turns an unmarked document's page-level goals relative to their Lesson's box, renames the table, records layout Edits as diagram-layout and keeps the old ones, runs twice as a no-op, and is undone by the restore SQL in its PR`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      const columns = "course_id, kind, lineage_id, x, y, w, h, colour";
      const order = "ORDER BY course_id, kind, lineage_id";
      const oldRows = () =>
        rows(`SELECT ${columns} FROM ${table("planning_placement")} ${order}`);
      const layoutRows = () =>
        rows(
          `SELECT ${columns}, dependent_lineage_id, look FROM ${table("diagram_layout")} ${order}, dependent_lineage_id`
        );
      const documents = () =>
        rows(
          `SELECT id, document::text AS document, rev FROM ${table("planning_diagram")} ORDER BY id`
        );
      const editKinds = () =>
        rows(`SELECT id, entity_kind FROM ${table("edit")} ORDER BY id`);
      const constraints = (name: string) =>
        rows(
          `SELECT conname FROM pg_constraint WHERE conrelid = to_regclass('public.${table(name)}') ORDER BY conname`
        );
      try {
        await exec(SEED);
        await db.execute(
          sql`INSERT INTO "course-video-manager_planning_diagram" (id, course_id, document, rev) VALUES ('pd', 'course', ${JSON.stringify(storedDocumentWithBoxesNotesAndSessionMeta())}::jsonb, 830), ('pd-blank', 'blank', ${JSON.stringify({ store: {}, schema: {} })}::jsonb, 1), ('pd-flat', 'flat', ${JSON.stringify(FLAT_DOCUMENT)}::jsonb, 6)`
        );
        const before = await documents();
        const constraintsBefore = await constraints("planning_placement");
        expect(await oldRows()).toEqual(ROWS_BEFORE);

        await migrateThrough(db, TAG);

        const after = await rows(
          `SELECT id, document, rev, legacy_document::text AS legacy, legacy_layout FROM ${table("planning_diagram")} ORDER BY id`
        );
        expect(after).toEqual([
          {
            id: "pd",
            document: notesAndDrawingsWrittenByHand(),
            rev: 831,
            legacy: before[0]?.["document"],
            legacy_layout: {
              "goal-a": { x: 0, y: 0 },
              "goal-b": { x: 0, y: 140 },
            },
          },
          {
            id: "pd-blank",
            document: { store: {}, schema: {} },
            rev: 1,
            legacy: before[1]?.["document"],
            legacy_layout: null,
          },
          {
            id: "pd-flat",
            document: FLAT_NOTES_AND_DRAWINGS,
            rev: 7,
            legacy: before[2]?.["document"],
            legacy_layout: null,
          },
        ]);
        expect(await layoutRows()).toEqual(ROWS_AFTER);
        expect(await constraints("planning_placement")).toEqual([]);
        expect(await editKinds()).toEqual([
          { id: "edit-box", entity_kind: "placement" },
          { id: "edit-lesson", entity_kind: "lesson" },
        ]);
        await exec(
          `INSERT INTO ${table("edit")} (id, user_id, entity_kind, entity_lineage, action) VALUES ('edit-layout', 'user_matt', 'diagram-layout', 'goal-b', 'update')`
        );

        const migrated = await documents();
        const migratedConstraints = await constraints("diagram_layout");
        const statements = readFileSync(
          join(MIGRATIONS_FOLDER, `${TAG}.sql`),
          "utf-8"
        ).split("--> statement-breakpoint");
        for (const statement of statements) await exec(statement);
        expect(await documents()).toEqual(migrated);
        expect(await layoutRows()).toEqual(ROWS_AFTER);
        expect(await constraints("diagram_layout")).toEqual(
          migratedConstraints
        );

        await exec(RESTORE_SQL_IN_PR_BODY);
        expect(await documents()).toEqual([
          { ...before[0], rev: 832 },
          before[1],
          { ...before[2], rev: 8 },
        ]);
        expect(await oldRows()).toEqual(ROWS_RESTORED);
        expect(await constraints("planning_placement")).toEqual(
          constraintsBefore
        );
        expect(await editKinds()).toEqual([
          { id: "edit-box", entity_kind: "placement" },
          { id: "edit-layout", entity_kind: "diagram-layout" },
          { id: "edit-lesson", entity_kind: "lesson" },
        ]);
        await expect(
          exec(
            `INSERT INTO ${table("edit")} (id, user_id, entity_kind, entity_lineage, action) VALUES ('refused', 'user_matt', 'diagram-layout', 'goal-b', 'update')`
          )
        ).rejects.toThrow();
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
