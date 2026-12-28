import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/pg-core";
import { createTable } from "./table-creator.js";
import { users } from "./schema-user.js";

export const EDIT_ENTITY_KINDS = [
  "section",
  "lesson",
  "video",
  "clip",
  "chapter",
  "learning-goal",
  "clip-mockup",
  "overlay",
  "clip-web-link",
  "posting-queue-entry",
  "commit",
  "course-member",
  "course",
  "pitch",
  "diagram",
  "diagram-component",
  "thumbnail",
  "clip-mockup-comment",
  "video-file",
  "learning-goal-dependency",
  "planning-diagram",
  "diagram-layout",
  "branch",
  "branch-editor",
  "conflict",
  "change-request",
] as const;

export type EditEntityKind = (typeof EDIT_ENTITY_KINDS)[number];

export const STORED_EDIT_ENTITY_KINDS = [
  ...EDIT_ENTITY_KINDS,
  "placement",
] as const;

export type StoredEditEntityKind = (typeof STORED_EDIT_ENTITY_KINDS)[number];

export const editEntityKindOf = (
  stored: StoredEditEntityKind
): EditEntityKind => (stored === "placement" ? "diagram-layout" : stored);

export const EDIT_ACTIONS = [
  "create",
  "update",
  "move",
  "archive",
  "restore",
  "delete",
  "commit",
  "revert",
  "publish",
  "grant",
  "revoke",
  "resolve",
  "merge",
  "close",
] as const;

export type EditAction = (typeof EDIT_ACTIONS)[number];

export const MAIN_BRANCH = "main";

const quoted = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

export const edits = createTable(
  "edit",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    at: timestamp("at", { mode: "date", withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    userId: varchar("user_id", { length: 255 }).notNull(),
    courseId: varchar("course_id", { length: 255 }),
    branch: text("branch").notNull().default(MAIN_BRANCH),
    entityKind: text("entity_kind").$type<StoredEditEntityKind>().notNull(),
    entityLineage: varchar("entity_lineage", { length: 255 }).notNull(),
    action: text("action").$type<EditAction>().notNull(),
    commitId: varchar("commit_id", { length: 255 }),
    jobId: varchar("job_id", { length: 255 }),
    note: text("note"),
    backfilled: boolean("backfilled").notNull().default(false),
  },
  (table) => [
    foreignKey({
      name: "edit_user_fk",
      columns: [table.userId],
      foreignColumns: [users.id],
    }),
    check(
      "edit_entity_kind_valid",
      sql`${table.entityKind} IN (${quoted(STORED_EDIT_ENTITY_KINDS)})`
    ),
    check(
      "edit_action_valid",
      sql`${table.action} IN (${quoted(EDIT_ACTIONS)})`
    ),
    index("edit_at_idx").on(table.at),
    index("edit_course_id_idx").on(table.courseId),
    index("edit_user_id_idx").on(table.userId),
    index("edit_entity_lineage_idx").on(table.entityLineage),
  ]
);

export const EDIT_LOG_APPEND_ONLY_SQL = [
  `CREATE OR REPLACE FUNCTION "course-video-manager_edit_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'The Edit Log is append-only: % of an Edit is refused', TG_OP USING ERRCODE = 'restrict_violation';
END;
$$`,
  `DROP TRIGGER IF EXISTS "edit_append_only" ON "course-video-manager_edit"`,
  `CREATE TRIGGER "edit_append_only" BEFORE UPDATE OR DELETE ON "course-video-manager_edit" FOR EACH ROW EXECUTE FUNCTION "course-video-manager_edit_append_only"()`,
] as const;
