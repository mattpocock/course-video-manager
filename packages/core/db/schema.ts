import type { DatabaseId } from "./ids.js";
import type { ConflictRule } from "../services/tree-merge-choice.js";
import { relations, sql, type InferSelectModel } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  type PgTableExtraConfigValue,
} from "drizzle-orm/pg-core";
import { createTable } from "./table-creator.js";
import { users } from "./schema-user.js";
import type { BulletPanelBullet } from "../features/videos/bullet-panel.js";
import {
  COURSE_ROLES,
  type CourseRole,
} from "../features/courses/course-role.js";
import type { VideoFormat } from "../features/videos/video-format.js";
import {
  ACTIVITIES_AS_SQL_LIST,
  type Activity,
} from "../features/active-time/activity.js";
import type { TranscriptionStatus } from "../features/videos/transcription-status.js";
import type { ClipMockupVoiceStatus } from "../features/clip-mockups/voice-status.js";
import type { ClipOrigin } from "../features/videos/clip-origin.js";
import type { ThumbnailDiagramSource } from "../lib/thumbnail-diagram-sources.js";
import type { ThumbnailDiagramDocument } from "../lib/thumbnail-diagram.js";
import type {
  AgentSessionEntryKind,
  SkillCallVia,
} from "../features/agent-sessions/agent-session-entry.js";
import type {
  RecordingSessionScene,
  RecordingSessionStatus,
  VideoRecorder,
} from "../features/videos/recorder.js";
import type { PostingQueueEntryState } from "../features/posting-queue/slot-schedule.js";
export { createTable } from "./table-creator.js";

const varcharCollateC = customType<{
  data: string;
  notNull: boolean;
  default: boolean;
}>({
  dataType() {
    return 'varchar(255) COLLATE "C"';
  },
});

const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

export const courses = createTable(
  "course",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name: text("name").notNull(),
    slug: text("slug"),
    archived: boolean("archived").notNull().default(false),
    memory: text("memory").notNull().default(""),
    role: text("role").$type<CourseRole>(),
    agentsMayMerge: boolean("agents_may_merge").notNull().default(false),
    createdAt: timestamp("created_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("course_slug_uniq")
      .on(table.slug)
      .where(sql`NOT ${table.archived}`),
    check(
      "course_role_valid",
      sql`${table.role} IN (${sql.raw(COURSE_ROLES.map((role) => `'${role}'`).join(", "))})`
    ),
  ]
);

/**
 * The stored lifecycle of a Draft or Commit row (ADR 0059, mattpocock/personal-wiki#1039): the Draft, or a
 * Commit and its Publish.
 * - `draft`: the single mutable working copy per course — the only state
 *   that accepts section/lesson/video/clip writes.
 * - `committed`: a Commit (an immutable copy of the Draft, named) never
 *   Published.
 * - `publishing`: a Commit with a Publish in progress. At most one per course.
 *   Landed when its release lands (the Dropbox `course.json` rename), or
 *   failed.
 * - `published`: a Commit whose latest Publish landed.
 * - `publish_failed`: a Commit whose latest Publish failed. Kept, never
 *   deleted: it can be Published again while it is the head.
 * The database is authoritative for this state; no positional/name-based
 * inference (see issue #1348). Read it only through the Publish Status
 * mapping in `services/commit.ts` (issue #2825). A plain text column with no
 * check constraint, so a new value needs no migration.
 */
export type DraftOrCommitState =
  "draft" | "committed" | "publishing" | "published" | "publish_failed";

export const commits = createTable(
  "commit",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    repoId: varchar("course_id", { length: 255 })
      .references(() => courses.id, { onDelete: "cascade" })
      .notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    message: text("message").notNull().default(""),
    commitState: text("state")
      .$type<DraftOrCommitState>()
      .notNull()
      .default("draft"),
    // Set true the moment a Draft accepts a section/lesson/video/clip write
    // (see draft-guard.server.ts's lockAndAssertDraft, the single choke point
    // every such write passes through). Answers "does this Draft need a
    // Publish?" without diffing against the last Published Commit. Reset to
    // false by every Commit, in the Commit's own transaction. Meaningless on
    // a Commit (immutable): never read there. Existing rows
    // predate this column and read `false` regardless of prior edits — no
    // backfill, by design.
    hasChanges: boolean("has_changes").notNull().default(false),
    createdAt: timestamp("created_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    madeById: varchar("made_by_id", { length: 255 }).references(() => users.id),
    madeByBackfilled: boolean("made_by_backfilled").notNull().default(false),
    branchId: varchar("branch_id", { length: 255 }),
  },
  (table): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "commit_branch_fk",
      columns: [table.branchId],
      foreignColumns: [branches.id],
    }),
    index("commit_branch_id_idx").on(table.branchId),
    check(
      "commit_backfilled_has_maker",
      sql`NOT ${table.madeByBackfilled} OR ${table.madeById} IS NOT NULL`
    ),
    // At most one Publish in progress per course (issue #1348) — Publish checks
    // this in-transaction; the partial index makes the DB authoritative.
    uniqueIndex("commit_one_publishing_uniq")
      .on(table.repoId)
      .where(sql`${table.commitState} = 'publishing'`),
    // Postgres does not index FK columns automatically. The publishing-only
    // unique index above doesn't help a general "all Commits of this course"
    // lookup (e.g. finding the Draft or the head Commit), which otherwise
    // scans the whole commit table.
    index("commit_course_id_idx").on(table.repoId),
  ]
);

export type BranchState = "open" | "merged" | "deleted";

export const branches = createTable(
  "branch",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    courseId: varchar("course_id", { length: 255 }).notNull(),
    name: text("name").notNull(),
    ownerId: varchar("owner_id", { length: 255 }),
    state: text("state").$type<BranchState>().notNull().default("open"),
    headCommitId: varchar("head_commit_id", { length: 255 }),
    mergeBaseCommitId: varchar("merge_base_commit_id", { length: 255 }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    closedAt: timestamp("closed_at", { mode: "date", withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: "branch_course_fk",
      columns: [table.courseId],
      foreignColumns: [courses.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "branch_owner_fk",
      columns: [table.ownerId],
      foreignColumns: [users.id],
    }),
    foreignKey({
      name: "branch_head_commit_fk",
      columns: [table.headCommitId],
      foreignColumns: [commits.id],
    }).onDelete("set null"),
    foreignKey({
      name: "branch_merge_base_commit_fk",
      columns: [table.mergeBaseCommitId],
      foreignColumns: [commits.id],
    }).onDelete("set null"),
    check(
      "branch_state_valid",
      sql`${table.state} IN ('open', 'merged', 'deleted')`
    ),
    check(
      "branch_closed_when_not_open",
      sql`(${table.state} = 'open') = (${table.closedAt} IS NULL)`
    ),
    check(
      "branch_main_has_no_owner",
      sql`${table.name} <> 'main' OR ${table.ownerId} IS NULL`
    ),
    uniqueIndex("branch_open_name_uniq")
      .on(table.courseId, table.name)
      .where(sql`${table.state} = 'open'`),
    index("branch_course_id_idx").on(table.courseId),
  ]
);

export const branchEditors = createTable(
  "branch_editor",
  {
    branchId: varchar("branch_id", { length: 255 }).notNull(),
    userId: varchar("user_id", { length: 255 }).notNull(),
    addedById: varchar("added_by_id", { length: 255 }).notNull(),
    addedAt: timestamp("added_at", { mode: "date", withTimezone: true })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    primaryKey({ columns: [table.branchId, table.userId] }),
    foreignKey({
      name: "branch_editor_branch_fk",
      columns: [table.branchId],
      foreignColumns: [branches.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "branch_editor_user_fk",
      columns: [table.userId],
      foreignColumns: [users.id],
    }),
    foreignKey({
      name: "branch_editor_added_by_fk",
      columns: [table.addedById],
      foreignColumns: [users.id],
    }),
    index("branch_editor_user_id_idx").on(table.userId),
  ]
);

export const CONFLICT_RESOLUTIONS = ["ours", "theirs", "edited"] as const;
export type ConflictResolution = (typeof CONFLICT_RESOLUTIONS)[number];

const STORED_CONFLICT_RULES = [
  "field",
  "text",
  "move",
  "neighbour",
  "gap",
  "archive",
  "parent",
  "end",
  "cycle",
] as const satisfies readonly ConflictRule[];

export const conflicts = createTable(
  "conflict",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    branchId: varchar("branch_id", { length: 255 }).notNull(),
    rule: text("rule").$type<ConflictRule>().notNull(),
    entityKind: text("entity_kind").notNull(),
    lineageId: text("lineage_id").notNull(),
    label: text("label").notNull(),
    field: text("field").notNull(),
    base: jsonb("base"),
    ours: jsonb("ours"),
    theirs: jsonb("theirs"),
    mergedCommitId: varchar("merged_commit_id", { length: 255 }).notNull(),
    resolution: text("resolution").$type<ConflictResolution>(),
    resolvedValue: jsonb("resolved_value"),
    resolvedById: varchar("resolved_by_id", { length: 255 }),
    resolvedAt: timestamp("resolved_at", { mode: "date", withTimezone: true }),
    mergeCommitId: varchar("merge_commit_id", { length: 255 }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    foreignKey({
      name: "conflict_branch_fk",
      columns: [table.branchId],
      foreignColumns: [branches.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "conflict_merged_commit_fk",
      columns: [table.mergedCommitId],
      foreignColumns: [commits.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "conflict_merge_commit_fk",
      columns: [table.mergeCommitId],
      foreignColumns: [commits.id],
    }).onDelete("set null"),
    foreignKey({
      name: "conflict_resolved_by_fk",
      columns: [table.resolvedById],
      foreignColumns: [users.id],
    }),
    check(
      "conflict_rule_valid",
      sql`${table.rule} IN (${sql.raw(STORED_CONFLICT_RULES.map((r) => `'${r}'`).join(", "))})`
    ),
    check(
      "conflict_resolution_valid",
      sql`${table.resolution} IS NULL OR ${table.resolution} IN ('ours', 'theirs', 'edited')`
    ),
    index("conflict_branch_id_idx").on(table.branchId),
  ]
);

export const CHANGE_REQUEST_STATES = ["open", "merged", "closed"] as const;
export type ChangeRequestState = (typeof CHANGE_REQUEST_STATES)[number];

export const changeRequests = createTable(
  "change_request",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    courseId: varchar("course_id", { length: 255 }).notNull(),
    branchId: varchar("branch_id", { length: 255 }).notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    authorId: varchar("author_id", { length: 255 }).notNull(),
    state: text("state").$type<ChangeRequestState>().notNull().default("open"),
    mergeCommitId: varchar("merge_commit_id", { length: 255 }),
    mergedById: varchar("merged_by_id", { length: 255 }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    closedAt: timestamp("closed_at", { mode: "date", withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: "change_request_course_fk",
      columns: [table.courseId],
      foreignColumns: [courses.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "change_request_branch_fk",
      columns: [table.branchId],
      foreignColumns: [branches.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "change_request_author_fk",
      columns: [table.authorId],
      foreignColumns: [users.id],
    }),
    foreignKey({
      name: "change_request_merge_commit_fk",
      columns: [table.mergeCommitId],
      foreignColumns: [commits.id],
    }).onDelete("set null"),
    foreignKey({
      name: "change_request_merged_by_fk",
      columns: [table.mergedById],
      foreignColumns: [users.id],
    }),
    check(
      "change_request_state_valid",
      sql`${table.state} IN ('open', 'merged', 'closed')`
    ),
    check(
      "change_request_closed_when_not_open",
      sql`(${table.state} = 'open') = (${table.closedAt} IS NULL)`
    ),
    uniqueIndex("change_request_open_branch_uniq")
      .on(table.branchId)
      .where(sql`${table.state} = 'open'`),
    index("change_request_course_id_idx").on(table.courseId),
  ]
);

export const commitParents = createTable(
  "commit_parent",
  {
    commitId: varchar("commit_id", { length: 255 }).notNull(),
    parentId: varchar("parent_id", { length: 255 }).notNull(),
    position: integer("position").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.commitId, table.position] }),
    foreignKey({
      name: "commit_parent_commit_fk",
      columns: [table.commitId],
      foreignColumns: [commits.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "commit_parent_parent_fk",
      columns: [table.parentId],
      foreignColumns: [commits.id],
    }).onDelete("cascade"),
    check("commit_parent_position_valid", sql`${table.position} IN (0, 1)`),
    check(
      "commit_parent_not_itself",
      sql`${table.commitId} <> ${table.parentId}`
    ),
    index("commit_parent_parent_id_idx").on(table.parentId),
  ]
);

export const sections = createTable(
  "section",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    commitId: varchar("commit_id", { length: 255 })
      .references(() => commits.id, { onDelete: "cascade" })
      .notNull(),
    previousCommitSectionId: varchar("previous_commit_section_id", {
      length: 255,
    }),
    lineageId: varchar("lineage_id", { length: 255 })
      .notNull()
      .$defaultFn(() => crypto.randomUUID()),
    title: text("title").notNull().default(""),
    description: text("description").notNull().default(""),
    archivedAt: timestamp("archived_at", {
      mode: "date",
      withTimezone: true,
    }),
    rev: integer("rev").notNull().default(0),
    createdAt: timestamp("created_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    order: doublePrecision("order").notNull(),
  },
  (table) => [
    uniqueIndex("section_version_order_uniq")
      .on(table.commitId, table.order)
      .where(sql`${table.archivedAt} IS NULL`),
  ]
);

export const lessons = createTable(
  "lesson",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    sectionId: varchar("section_id", { length: 255 })
      .references(() => sections.id, { onDelete: "cascade" })
      .notNull(),
    previousCommitLessonId: varchar("previous_commit_lesson_id", {
      length: 255,
    }),
    lineageId: varchar("lineage_id", { length: 255 })
      .notNull()
      .$defaultFn(() => crypto.randomUUID()),
    title: text("title").notNull().default(""),
    description: text("description").notNull().default(""),
    icon: varchar("icon", { length: 255 }),
    priority: integer("priority").notNull().default(2),
    authoringStatus: text("authoring_status"),
    // An Optional Lesson: a learner may skip it and still finish the Course.
    // It reaches course.json as `"optional": true`, and only when true.
    optional: boolean("optional").notNull().default(false),
    rev: integer("rev").notNull().default(0),
    createdAt: timestamp("created_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    order: doublePrecision("order").notNull(),
    archived: boolean("archived").notNull().default(false),
  },
  (table) => [
    uniqueIndex("lesson_section_order_uniq")
      .on(table.sectionId, table.order)
      .where(sql`NOT ${table.archived}`),
  ]
);

/**
 * A Learning Goal — what a learner is expected to come away knowing,
 * authored BEFORE lessons, videos or Chapters are scaffolded. It belongs to a
 * Course's Draft, or a Commit's copy of it, and to at most one Lesson
 * (ADR 0063, mattpocock/personal-wiki#1044); its Section is derived from that Lesson.
 *
 * Expand phase: `sectionId` is still written and read, and `commitId`
 * is nullable only because code from before 0060 inserts goals without it.
 * Every insert here writes it. A later contract migration drops `sectionId`
 * and makes `commitId` NOT NULL.
 */
export const learningGoals = createTable(
  "learning_goal",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    commitId: varchar("commit_id", { length: 255 }).references(
      () => commits.id,
      { onDelete: "cascade" }
    ),
    lessonId: varchar("lesson_id", { length: 255 }).references(
      () => lessons.id,
      { onDelete: "set null" }
    ),
    sectionId: varchar("section_id", { length: 255 }).references(
      () => sections.id,
      { onDelete: "cascade" }
    ),
    lineageId: varchar("lineage_id", { length: 255 })
      .notNull()
      .default(sql`gen_random_uuid()::text`),
    title: text("title").notNull().default(""),
    description: text("description").notNull().default(""),
    priority: integer("priority").notNull().default(2),
    createdAt: timestamp("created_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    order: doublePrecision("order").notNull(),
    archived: boolean("archived").notNull().default(false),
  },
  (table) => [
    index("learning_goal_section_id_idx").on(table.sectionId),
    index("learning_goal_commit_id_idx").on(table.commitId),
    index("learning_goal_lesson_id_idx").on(table.lessonId),
  ]
);

export const pitches = createTable("pitch", {
  id: varchar("id", { length: 255 })
    .notNull()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  title: text("title").notNull().default(""),
  description: text("description").notNull().default(""),
  contentPlan: text("content_plan").notNull().default(""),
  youtubeTitle: text("youtube_title").notNull().default(""),
  youtubeThumbnailDescription: text("youtube_thumbnail_description")
    .notNull()
    .default(""),
  newsletterTitle: text("newsletter_title").notNull().default(""),
  tweet: text("tweet").notNull().default(""),
  priority: integer("priority").notNull().default(2),
  effort: integer("effort").notNull().default(2),
  archived: boolean("archived").notNull().default(false),
  rev: integer("rev").notNull().default(0),
  createdAt: timestamp("created_at", {
    mode: "date",
    withTimezone: true,
  })
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp("updated_at", {
    mode: "date",
    withTimezone: true,
  })
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

export const videos = createTable(
  "video",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    lessonId: varchar("lesson_id", { length: 255 }).references(
      () => lessons.id,
      {
        onDelete: "cascade",
      }
    ),
    pitchId: varchar("pitch_id", { length: 255 }).references(() => pitches.id, {
      onDelete: "set null",
    }),
    lineageId: varchar("lineage_id", { length: 255 })
      .notNull()
      .$defaultFn(() => crypto.randomUUID()),
    title: text("title").notNull(),
    originalFootagePath: text("original_footage_path").notNull(),
    body: text("body"),
    description: text("video_description"),
    // The Old Script: the screenplay-style plan written before Setup
    // Instructions. Read-only (nothing writes it), copied into Commits and
    // duplicates, never emitted into the shipped course.json.
    script: text("script"),
    setupInstructions: text("setup_instructions"),
    /**
     * The YouTube Draft: the title and description typed on the Video's
     * YouTube page, saved as they are typed. Null until first saved (the page
     * then offers the Pitch's YouTube title). See migration 0054.
     */
    youtubeDraftTitle: text("youtube_draft_title"),
    youtubeDraftDescription: text("youtube_draft_description"),
    archived: boolean("archived").notNull().default(false),
    free: boolean("free").notNull().default(false),
    format: text("format").notNull().default("landscape"),
    /**
     * The Recorder this Video is filmed with — see VIDEO_RECORDERS
     * (features/videos/recorder.ts). Null reads as OBS: every Video filmed
     * before the choice existed was. See migrations 0031 and 0033 (the CVM
     * recorder was stored as `new-recorder` before 0033).
     */
    recorder: text("recorder").$type<VideoRecorder>(),
    rev: integer("rev").notNull().default(0),
    createdAt: timestamp("created_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: timestamp("updated_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("video_lesson_title_uniq")
      .on(table.lessonId, table.title)
      .where(sql`NOT ${table.archived}`),
    // Postgres does not index FK columns automatically, so resolving a Pitch's
    // videos would otherwise scan the whole video table once per Pitch.
    index("video_pitch_id_idx").on(table.pitchId),
    // Mirrors VIDEO_FORMATS (features/videos/video-format.ts). Without it a
    // retired value outlives its rename: migration 0004 (standard → landscape)
    // never ran on production, and every Video stayed 'standard' while
    // `--format landscape` filters silently missed them. See migration 0027.
    check("video_format_valid", sql`${table.format} IN ('landscape', 'short')`),
    // Mirrors VIDEO_RECORDERS (features/videos/recorder.ts).
    check(
      "video_recorder_valid",
      sql`${table.recorder} IS NULL OR ${table.recorder} IN ('obs', 'cvm')`
    ),
  ]
);

export const clips = createTable(
  "clip",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    lineageId: varchar("lineage_id", { length: 255 })
      .notNull()
      .default(sql`gen_random_uuid()::text`),
    videoId: varchar("video_id", { length: 255 })
      .references(() => videos.id, { onDelete: "cascade" })
      .notNull(),
    videoFilename: text("video_filename").notNull(),
    sourceStartTime: doublePrecision("source_start_time").notNull(),
    sourceEndTime: doublePrecision("source_end_time").notNull(),
    createdAt: timestamp("created_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    order: varcharCollateC("order").notNull(),
    archived: boolean("archived").notNull().default(false),
    text: text("text").notNull(),
    transcribedAt: timestamp("transcribed_at", {
      mode: "date",
      withTimezone: true,
    }),
    /**
     * Where the Clip's Transcription stands — see TRANSCRIPTION_STATUSES
     * (features/videos/transcription-status.ts). `transcribedAt` alone could
     * not tell queued, failed and never-transcribed apart (all null). Defaults
     * to `done` because every insert but a fresh recording already has its
     * text; the recording paths insert `queued` explicitly. See migration 0028.
     */
    transcriptionStatus: text("transcription_status")
      .$type<TranscriptionStatus>()
      .notNull()
      .default("done"),
    scene: varchar("scene", { length: 255 }),
    profile: varchar("profile", { length: 255 }),
    pauseType: varchar("pause_type", { length: 255 }).notNull().default("none"),
    /**
     * Clip Zoom — "none" or "subtle". Legal only on a camera scene; see
     * `app/features/videos/clip-zoom.ts` for the rule and for the shot itself.
     */
    zoomType: varchar("zoom_type", { length: 255 }).notNull().default("none"),
    diagramSnapshotId: varchar("diagram_snapshot_id", {
      length: 255,
    }).references(() => diagramSnapshots.id, { onDelete: "set null" }),
    /**
     * The Recording Session a CVM-recorder Clip was cut from. Null for every
     * OBS Clip. For a CVM-recorder Clip, `videoFilename` holds the Session's
     * mic file and `scene` the scene in force at the Clip's start.
     */
    recordingSessionId: varchar("recording_session_id", {
      length: 255,
    }).references(() => recordingSessions.id),
    /**
     * Scene Override — the scene this Clip is drawn in for its whole length,
     * replacing its Recording Session's scene events. Null follows them.
     */
    sceneOverride: varchar("scene_override", {
      length: 255,
    }).$type<RecordingSessionScene>(),
    /**
     * Clip Origin — how the Clip came to exist; see CLIP_ORIGINS
     * (features/videos/clip-origin.ts). Defaults to `video-editor`, which
     * every Clip from before the column holds; `cvm clip add` writes `cli`,
     * and a user-made copy (Create video from selection, Duplicate Video or
     * Course) writes `copy`. Only `video-editor` Clips count in
     * the footage stats.
     */
    origin: text("origin")
      .$type<ClipOrigin>()
      .notNull()
      .default("video-editor"),
  },
  (table) => [
    index("clip_recording_session_id_idx").on(table.recordingSessionId),
    // Mirrors CLIP_ORIGINS (features/videos/clip-origin.ts).
    check(
      "clip_origin_valid",
      sql`${table.origin} IN ('video-editor', 'cli', 'copy')`
    ),
    // Mirrors RECORDING_SESSION_SCENES (features/videos/recorder.ts).
    check(
      "clip_scene_override_valid",
      sql`${table.sceneOverride} IS NULL OR ${table.sceneOverride} IN ('Camera', 'Code', 'No Face')`
    ),
    // The diagram playground resolves clips-per-snapshot for every snapshot it
    // renders. Without this the FK column is unindexed (Postgres does not index
    // FKs automatically) and each lookup seq-scans the whole clip table.
    index("clip_diagram_snapshot_id_idx").on(table.diagramSnapshotId),
    // Same FK-indexing gap as above, but for the far hotter path: resolving a
    // Video's clips (course structure, transcripts, export) otherwise
    // seq-scans the whole clip table once per Video.
    index("clip_video_id_idx").on(table.videoId),
    index("clip_transcribing_video_id_idx")
      .on(table.videoId)
      .where(sql`${table.transcriptionStatus} = 'transcribing'`),
    // The sidebar's footage stats (services/db-footage-stats.server.ts) read
    // the Clips filmed in the last 365 days on every page load. A Clip is
    // dated by the earlier of when it was made and when it was transcribed
    // (a copy carries its original's transcription time), so the index is on
    // that expression; without it the read seq-scans every Clip.
    index("clip_filmed_at_idx").on(
      sql`least(${table.createdAt}, ${table.transcribedAt})`
    ),
    // Mirrors TRANSCRIPTION_STATUSES (features/videos/transcription-status.ts).
    check(
      "clip_transcription_status_valid",
      sql`${table.transcriptionStatus} IN ('queued', 'transcribing', 'failed', 'done')`
    ),
  ]
);

/**
 * A Clip's Layers (ADR 0056, mattpocock/personal-wiki#1036), bottom (`position` 0) to top. A Clip with no
 * rows is one Scene Layer at full volume, so an untouched Clip has none and
 * every Clip from before Layers needs no backfill. Written whole, a Clip at a
 * time (`setClipLayers`); read through `clipLayersRelation` and
 * `features/videos/clip-layer.ts`, never raw.
 *
 * A Footage Layer draws either a file (`footage_path`, root-relative, ADR
 * 0040 (mattpocock/personal-wiki#1018), from `footage_start` seconds in) or its Clip's own Recording
 * Session's `camera` or `screen` (`session_file`), which plays on the Clip's
 * own clock. The Source Crop is fractions of the Footage's frame, the
 * Placement output pixels of the Video's frame. The span (`span_at`,
 * `span_duration`, seconds from the Clip's start) is null for the whole Clip.
 * Copied with its Clip on every copy path.
 */
export const clipLayers = createTable(
  "clip_layer",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    clipId: varchar("clip_id", { length: 255 })
      .references(() => clips.id, { onDelete: "cascade" })
      .notNull(),
    position: integer("position").notNull(),
    kind: text("kind").$type<"scene" | "footage">().notNull(),
    footagePath: text("footage_path"),
    footageStart: doublePrecision("footage_start"),
    sessionFile: text("session_file").$type<"camera" | "screen">(),
    cropX: doublePrecision("crop_x"),
    cropY: doublePrecision("crop_y"),
    cropW: doublePrecision("crop_w"),
    cropH: doublePrecision("crop_h"),
    placeX: integer("place_x"),
    placeY: integer("place_y"),
    placeW: integer("place_w"),
    placeH: integer("place_h"),
    volume: doublePrecision("volume").notNull(),
    spanAt: doublePrecision("span_at"),
    spanDuration: doublePrecision("span_duration"),
  },
  (table) => [
    uniqueIndex("clip_layer_clip_position_uniq").on(
      table.clipId,
      table.position
    ),
    check("clip_layer_kind_valid", sql`${table.kind} IN ('scene', 'footage')`),
    check(
      "clip_layer_session_file_valid",
      sql`${table.sessionFile} IS NULL OR ${table.sessionFile} IN ('camera', 'screen')`
    ),
  ]
);

/**
 * A Recording Session filmed with the CVM recorder: one start-to-stop capture
 * of three Footage files (camera, screen, mic) on one shared clock, plus its
 * scene timeline (`recordingSessionSceneEvents`). The picture is drawn from
 * them at export, so nothing is baked in. OBS Recording Sessions are not
 * stored. File paths are stored as Clip Footage paths are. Never copied: see
 * SHARED_FOOTAGE in services/version-copy-manifest.ts.
 */
export const recordingSessions = createTable(
  "recording_session",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    /**
     * The Video it was filmed for. Nullable, and cleared rather than cascaded
     * when that Video row goes: every copy of the Video's Clips (a Commit, a
     * duplicated Course, a copied Video — archived Clips included) shares this
     * Recording Session, as an OBS Clip's copies share its Footage path, so it
     * must outlive the row it was filmed for (deleting a Video, or a Course,
     * deletes that row).
     */
    videoId: varchar("video_id", { length: 255 }).references(() => videos.id, {
      onDelete: "set null",
    }),
    cameraFilePath: text("camera_file_path").notNull(),
    screenFilePath: text("screen_file_path").notNull(),
    micFilePath: text("mic_file_path").notNull(),
    /** Shifts the mic later by this much at export — see DEFAULT_MIC_OFFSET_MS. */
    micOffsetMs: integer("mic_offset_ms").notNull().default(150),
    /**
     * The Mic EQ Setting the mic is exported with (`micEqSettings.id`). Every
     * Session names the one setting, MIC_EQ_SETTING_ID, so changing it re-EQs
     * every CVM-recorder Video. Not a foreign key: until the setting is first
     * saved there is no row, and the mic reads as DEFAULT_MIC_EQ.
     */
    micEqSettingId: varchar("mic_eq_setting_id", { length: 255 })
      .notNull()
      .default("default"),
    /** See RECORDING_SESSION_STATUSES (features/videos/recorder.ts). */
    status: text("status")
      .$type<RecordingSessionStatus>()
      .notNull()
      .default("recording"),
    startedAt: timestamp("started_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    stoppedAt: timestamp("stopped_at", { mode: "date", withTimezone: true }),
    /** The Silence Length fixed when recording started. */
    silenceLength: text("silence_length")
      .$type<"short" | "long">()
      .notNull()
      .default("short"),
    cameraFramesLost: integer("camera_frames_lost").notNull().default(0),
    screenFramesLost: integer("screen_frames_lost").notNull().default(0),
    /**
     * The Video Format it was filmed in (its Video's format when recording
     * started): every reader of its Clips' picture draws them in this format's
     * layout (`@/packages/scene-layout`).
     */
    format: text("format").$type<VideoFormat>().notNull().default("landscape"),
    /**
     * Whether it captured the screen. A Short's may be camera-only: then
     * `screenFilePath` names no file and nothing opens it.
     */
    screenCaptured: boolean("screen_captured").notNull().default(true),
    /**
     * The AV Calibration it was recorded under: the latest passed one when
     * recording started, whose threshold its silencedetect cut with. Null for
     * one from before AV Calibration, or recorded before any had passed
     * (the fixed default threshold).
     */
    avCalibrationId: varchar("av_calibration_id", {
      length: 255,
    }).references(() => avCalibrations.id, { onDelete: "set null" }),
  },
  (table) => [
    index("recording_session_video_id_idx").on(table.videoId),
    check(
      "recording_session_status_valid",
      sql`${table.status} IN ('recording', 'stopped', 'crashed')`
    ),
    check(
      "recording_session_silence_length_valid",
      sql`${table.silenceLength} IN ('short', 'long')`
    ),
    check(
      "recording_session_format_valid",
      sql`${table.format} IN ('landscape', 'short')`
    ),
  ]
);

export const activeTimeSpans = createTable(
  "active_time_span",
  {
    id: uuid("id").notNull().primaryKey(),
    activity: text("activity").$type<Activity>().notNull(),
    courseId: varchar("course_id", { length: 255 }).references(
      () => courses.id,
      { onDelete: "set null" }
    ),
    videoId: varchar("video_id", { length: 255 }).references(() => videos.id, {
      onDelete: "set null",
    }),
    route: varchar("route", { length: 255 }),
    branchId: varchar("branch_id", { length: 255 }),
    userId: varchar("user_id", { length: 255 }),
    startedAt: timestamp("started_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    endedAt: timestamp("ended_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    createdAt: timestamp("created_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("active_time_span_started_at_idx").on(table.startedAt),
    index("active_time_span_course_id_idx").on(table.courseId),
    index("active_time_span_video_id_idx").on(table.videoId),
    foreignKey({
      name: "active_time_span_branch_fk",
      columns: [table.branchId],
      foreignColumns: [branches.id],
    }).onDelete("set null"),
    foreignKey({
      name: "active_time_span_user_fk",
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    check(
      "active_time_span_activity_valid",
      sql`${table.activity} IN (${sql.raw(ACTIVITIES_AS_SQL_LIST)})`
    ),
    check(
      "active_time_span_ends_after_start",
      sql`${table.endedAt} >= ${table.startedAt}`
    ),
  ]
);

/**
 * An AV Calibration (GLOSSARY.md): one scripted check of Matt's mic, kept
 * whether it passed or failed; a cancelled one is never stored. Its mic,
 * camera and script files stay beside each other in the recordings area (`av-calibrations/<stamp> <id>/`), named here.
 */
export const avCalibrations = createTable(
  "av_calibration",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    /**
     * Passed when the speech loudness was inside the target band, the true
     * peak at or under the ceiling, and (since the clap step) enough claps
     * found agreeing within a frame, as the rules stood when it ran.
     */
    outcome: text("outcome").$type<"passed" | "failed">().notNull(),
    /** The RMS level of the silence, in dBFS. */
    noiseFloorDb: doublePrecision("noise_floor_db").notNull(),
    /** The integrated loudness of the reading rounds, in LUFS. */
    speechLufs: doublePrecision("speech_lufs").notNull(),
    /**
     * The true peak of the take, in dBTP (the clap window cut out, since the
     * clap step); null before the peak check.
     */
    truePeakDb: doublePrecision("true_peak_db"),
    /** The silence threshold it chose (speech - 16 dB, clamped), in dB. */
    thresholdDb: doublePrecision("threshold_db").notNull(),
    /** The recorder service's mic: its DirectShow name. */
    recorderMic: text("recorder_mic").notNull(),
    /** SCRIPT_VERSION of the script it ran. */
    scriptVersion: integer("script_version").notNull(),
    micFilePath: text("mic_file_path").notNull(),
    /**
     * The prompt schedule the run followed and the windows it was measured
     * over (JSON). The column keeps its old name: before #2355 the file also
     * held the browser detector's level trace (`browser-trace.json`).
     */
    scriptFilePath: text("browser_trace_path").notNull(),
    /**
     * THE CLAP STEP (#2095). Every column null before it. The recorder
     * service's camera: its DirectShow name.
     */
    cameraDevice: text("camera_device"),
    /** How many of the 5 claps were found in both the mic and the camera. */
    clapsFound: integer("claps_found"),
    /** Max - min of the paired claps' offsets, in ms; null with none found. */
    clapSpreadMs: doublePrecision("clap_spread_ms"),
    /**
     * The Mic Offset: median(video - audio) over the paired claps, in ms;
     * how much later the mic's sound is played at export. Null with none found.
     */
    micOffsetMs: doublePrecision("mic_offset_ms"),
    cameraFilePath: text("camera_file_path"),
  },
  (table) => [
    index("av_calibration_created_at_idx").on(table.createdAt),
    check(
      "av_calibration_outcome_valid",
      sql`${table.outcome} IN ('passed', 'failed')`
    ),
  ]
);

/**
 * A saved mic EQ: the three band gains, in dB, of OBS's 3-Band Equalizer (see
 * MicEq in features/videos/recorder.ts), applied to a Recording Session's mic
 * at export. One row today, MIC_EQ_SETTING_ID, written the first time Matt
 * saves the setting; before that the export uses DEFAULT_MIC_EQ.
 */
export const micEqSettings = createTable("mic_eq_setting", {
  id: varchar("id", { length: 255 }).notNull().primaryKey(),
  lowDb: doublePrecision("low_db").notNull(),
  midDb: doublePrecision("mid_db").notNull(),
  highDb: doublePrecision("high_db").notNull(),
});

/**
 * One live scene change in a Recording Session: from `fileTime` (seconds into
 * the Session's Footage) on, `scene` was live. Written as it happens; the
 * scene in force at any moment is the latest event at or before it.
 */
export const recordingSessionSceneEvents = createTable(
  "recording_session_scene_event",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    recordingSessionId: varchar("recording_session_id", { length: 255 })
      .references(() => recordingSessions.id, { onDelete: "cascade" })
      .notNull(),
    fileTime: doublePrecision("file_time").notNull(),
    scene: varchar("scene", { length: 255 })
      .$type<RecordingSessionScene>()
      .notNull(),
  },
  (table) => [
    index("recording_session_scene_event_session_time_idx").on(
      table.recordingSessionId,
      table.fileTime
    ),
    // Mirrors RECORDING_SESSION_SCENES (features/videos/recorder.ts).
    check(
      "recording_session_scene_event_scene_valid",
      sql`${table.scene} IN ('Camera', 'Code', 'No Face')`
    ),
  ]
);

/**
 * A CHAT HIGHLIGHT (GLOSSARY): a Broadcast chat message Matt showed on the
 * Live Stream picture, one row per showing. It belongs to the streamed
 * Recording Session (and so to its Video, whose Draft guard it goes through).
 * The author and text are as the card showed them. `shownAtMs` and
 * `hiddenAtMs` are when the card went on and off the picture, on the
 * recorder's Windows clock, the clock T0 is on: its place in the Footage is
 * `shownAtMs - t0Ms`. Null `hiddenAtMs`: still showing. It is never an
 * Overlay and never in an Export Hash; it may be made one later, on request.
 */
export const chatHighlights = createTable(
  "chat_highlight",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    /** As the Recording Session's: cleared, not cascaded, when the Video row goes. */
    videoId: varchar("video_id", { length: 255 }).references(() => videos.id, {
      onDelete: "set null",
    }),
    recordingSessionId: varchar("recording_session_id", { length: 255 })
      .references(() => recordingSessions.id, { onDelete: "cascade" })
      .notNull(),
    broadcastId: text("broadcast_id").notNull(),
    /** YouTube's id of the chat message. */
    messageId: text("message_id").notNull(),
    author: text("author").notNull(),
    text: text("text").notNull(),
    shownAtMs: doublePrecision("shown_at_ms").notNull(),
    hiddenAtMs: doublePrecision("hidden_at_ms"),
  },
  (table) => [
    index("chat_highlight_session_shown_idx").on(
      table.recordingSessionId,
      table.shownAtMs
    ),
  ]
);

/**
 * Web pages that were on screen (in a focused Chrome window) while a clip was
 * being recorded. Captured live during the optimistic-clip lifecycle from the
 * browser link-capture extension, one row per distinct URL shown during the
 * clip. See mattpocock/personal-wiki#998 and the
 * `chrome-extension/` directory.
 */
export const clipWebLinks = createTable("clip_web_link", {
  id: varchar("id", { length: 255 })
    .notNull()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  clipId: varchar("clip_id", { length: 255 })
    .references(() => clips.id, { onDelete: "cascade" })
    .notNull(),
  url: text("url").notNull(),
  title: text("title"),
  // Wall-clock time the URL was first shown during the clip. Used to order the
  // links within a clip chronologically.
  capturedAt: timestamp("captured_at", {
    mode: "date",
    withTimezone: true,
  })
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

/**
 * Transcript Words — Whisper's per-word timing for a Clip, one row per word.
 *
 * Offsets are CLIP-RELATIVE seconds (`0` = the Clip's own start), so they stay
 * meaningful independently of the source Footage file the Clip was cut from
 * (which can be re-recorded, moved, or deleted). Written whole-Clip-at-a-time
 * by a transcription (the `transcribe-clips` Job) or by slicing the Footage
 * sidecar on `cvm clip add`; read back by `cvm clip words`.
 *
 * There is no ordering column — order IS `start` ascending. Cascade-deleted
 * with the Clip, like `clipWebLinks`.
 */
export const clipTranscriptWords = createTable(
  "clip_transcript_word",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    clipId: varchar("clip_id", { length: 255 })
      .references(() => clips.id, { onDelete: "cascade" })
      .notNull(),
    /** Clip-relative start, seconds. `0` is the Clip's own start. */
    start: doublePrecision("start").notNull(),
    /** Clip-relative end, seconds. */
    end: doublePrecision("end").notNull(),
    text: text("text").notNull(),
  },
  (table) => [
    // Every read is "all the words of one Clip", and a Clip carries hundreds to
    // thousands of them. Postgres does not index FKs automatically (see the
    // note on `clip_diagram_snapshot_id_idx`), so without this each read
    // seq-scans the largest table in the schema.
    index("clip_transcript_word_clip_id_idx").on(table.clipId),
  ]
);

/**
 * An Agent Session (GLOSSARY.md): one Claude Code session that was on screen
 * while Clips were filmed. It belongs to no Video: a session is shown by every
 * Clip its entries are stored on, and every copy of those Clips (a Commit,
 * a duplicated Course) shares it rather than copying it.
 *
 * `sourceSessionId` is Claude Code's own id for the session, kept only to find
 * the Agent Session again when the same session is uploaded once more. It is
 * deliberately NOT unique: it is a lookup key, never an identity, and the
 * upload refuses when it finds more than one. course.json names a session by
 * `id`, never by this.
 *
 * Deleted once it has no entries left (`cvm video agent-sessions set/clear`).
 */
export const agentSessions = createTable(
  "agent_session",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    sourceSessionId: text("source_session_id").notNull(),
    createdAt: timestamp("created_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("agent_session_source_session_id_idx").on(table.sourceSessionId),
  ]
);

/**
 * An Agent Session Entry (GLOSSARY.md): one thing an Agent Session showed on
 * screen, stored on the Clip that shows it. Its time is `footageTime`, seconds
 * into the Clip's Footage FILE — not relative to the Clip's in-point — so a
 * retime of the Clip moves when it shows without touching the row. Its kind
 * and that kind's text fields are in `features/agent-sessions/
 * agent-session-entry.ts`; a skill's body and a tool's result are never
 * stored. `sequence` is the entry's place in its session, for entries written
 * at the same instant.
 *
 * Cascade-deleted with the Clip, and copied with it by every copy of a Clip
 * (`copyClipChildren`), still pointing at the same Agent Session.
 */
export const agentSessionEntries = createTable(
  "agent_session_entry",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    agentSessionId: varchar("agent_session_id", { length: 255 })
      .references(() => agentSessions.id, { onDelete: "cascade" })
      .notNull(),
    clipId: varchar("clip_id", { length: 255 })
      .references(() => clips.id, { onDelete: "cascade" })
      .notNull(),
    footageTime: doublePrecision("footage_time").notNull(),
    sequence: integer("sequence").notNull(),
    kind: text("kind").$type<AgentSessionEntryKind>().notNull(),
    text: text("text"),
    skill: text("skill"),
    via: text("via").$type<SkillCallVia>(),
    args: text("args"),
    tool: text("tool"),
    summary: text("summary"),
    resultIsError: boolean("result_is_error"),
  },
  (table) => [
    index("agent_session_entry_clip_id_idx").on(table.clipId),
    index("agent_session_entry_agent_session_id_idx").on(table.agentSessionId),
    // Mirrors AGENT_SESSION_ENTRY_KINDS (features/agent-sessions).
    check(
      "agent_session_entry_kind_valid",
      sql`${table.kind} IN ('userPrompt', 'assistantText', 'interrupt', 'skillCall', 'toolCall')`
    ),
    // Mirrors SKILL_CALL_VIAS (features/agent-sessions).
    check(
      "agent_session_entry_via_valid",
      sql`${table.via} IS NULL OR ${table.via} IN ('toolCall', 'slashCommand')`
    ),
  ]
);

/**
 * An Overlay — a rendered visual layer composited on top of a Video's footage
 * (GLOSSARY.md, "Overlays and transitions").
 *
 * Anchored to ONE Clip at `at`, a plain Clip-relative offset in seconds, so
 * retiming or reordering earlier Clips carries the anchor with them. Its
 * `durationInSeconds` is INDEPENDENT of that Clip's own length: an Overlay
 * commonly runs on past the end of its anchor Clip and across however many
 * further Clips it takes to fill its length.
 *
 * `kind` names which content-kind the Overlay carries — see
 * `features/videos/overlay-kind.ts` for the vocabulary and the coercion every
 * reader goes through. It defaults to `definitionCard`, the only kind that
 * existed before the column did, so every pre-existing row keeps rendering
 * exactly as it always has and no backfill is needed.
 *
 * `title` is the heading of whichever content-kind this is — the term for a
 * Definition Card, the panel's own heading for a Bullet Panel. `description` is
 * the Definition Card's body and is empty for every other kind; `bullets` is
 * the Bullet Panel's content and is null for every other kind. Kind-specific
 * columns rather than one opaque `content` blob, so a query can still read a
 * heading without knowing which kind it is looking at.
 *
 * `disableEnterAnimation` / `disableExitAnimation` sit on the Overlay itself
 * rather than inside any one kind's content: they govern the panel content AND
 * the kind-derived camera Transform together, which is what stops the camera
 * cutting while the content is still easing in.
 *
 * Diverges from the Clip soft-delete convention on purpose: an Overlay is HARD
 * deleted (no `archived` flag), because nothing in the schema references an
 * overlay row in either direction, so a delete can leave nothing dangling.
 * Same reasoning as `diagram_component`.
 */
export const overlays = createTable(
  "overlay",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    clipId: varchar("clip_id", { length: 255 })
      .references(() => clips.id, { onDelete: "cascade" })
      .notNull(),
    /** Clip-relative anchor offset, seconds. 0 = the Clip's own start. */
    at: doublePrecision("at").notNull(),
    /** How long the Overlay stays on screen, seconds. Not bounded by the Clip. */
    durationInSeconds: doublePrecision("duration_in_seconds").notNull(),
    /**
     * Which content-kind this Overlay carries — "definitionCard",
     * "bulletPanel", "chatCard" or "callToAction". Read through
     * `resolveOverlayKind`, never raw.
     */
    kind: varchar("kind", { length: 255 }).notNull().default("definitionCard"),
    /**
     * Cut into the Overlay instead of easing into it, and cut out of it
     * instead of easing out. They sit on the Overlay rather than inside its
     * content because they govern the kind-derived camera Transform AND the
     * content's own animation together — the two must never desync.
     */
    disableEnterAnimation: boolean("disable_enter_animation")
      .notNull()
      .default(false),
    disableExitAnimation: boolean("disable_exit_animation")
      .notNull()
      .default(false),
    title: text("title").notNull(),
    description: text("description").notNull(),
    /**
     * The Bullet Panel's bullets, in display order — null for every other
     * content-kind. Read through `parseBulletPanelBullets` on the way IN; by
     * the time a row is written the array is already validated.
     */
    bullets: jsonb("bullets").$type<BulletPanelBullet[]>(),
  },
  (table) => [
    // "Every Overlay on this Video" resolves Clip-by-Clip, so this FK column is
    // read on every export and every `overlay list`. Postgres does not index
    // FKs automatically (see the clip/video tables above for the same note).
    index("overlay_clip_id_idx").on(table.clipId),
  ]
);

export const videoPosts = createTable("video_post", {
  id: varchar("id", { length: 255 })
    .notNull()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  videoId: varchar("video_id", { length: 255 })
    .references(() => videos.id, { onDelete: "cascade" })
    .notNull(),
  platform: text("platform").notNull(),
  remoteId: text("remote_id"),
  remoteUrl: text("remote_url"),
  postedAt: timestamp("posted_at", {
    mode: "date",
    withTimezone: true,
  }),
  createdAt: timestamp("created_at", {
    mode: "date",
    withTimezone: true,
  })
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

/**
 * A Writer Chat: the conversation with the writer for one field of a Video,
 * in one mode, as the AI SDK's UI messages. Like the local-storage chats it
 * replaces, it belongs to that Video row only and no copy carries it.
 */
export const writerChats = createTable(
  "writer_chat",
  {
    videoId: varchar("video_id", { length: 255 })
      .references(() => videos.id, { onDelete: "cascade" })
      .notNull(),
    /** The WriterFieldId: "video-body", "video-description", … */
    fieldId: text("field_id").notNull(),
    mode: text("mode").notNull(),
    messages: jsonb("messages").$type<unknown[]>().notNull(),
    updatedAt: timestamp("updated_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    primaryKey({ columns: [table.videoId, table.fieldId, table.mode] }),
  ]
);

/**
 * A Posting Queue entry: one time a Short was added to the Posting Queue
 * (ADR 0057, mattpocock/personal-wiki#1037). Its state is one of POSTING_QUEUE_ENTRY_STATES
 * (features/posting-queue/slot-schedule.ts); Queued, Posting and Held are
 * live, and a Short has at most one live entry. Rows are never deleted: the
 * Slot Schedule reads past days' queue lengths and claims from them. Like a
 * Video Post, it belongs to that Video row only and no copy carries it.
 */
export const postingQueueEntries = createTable(
  "posting_queue_entry",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    videoId: varchar("video_id", { length: 255 })
      .references(() => videos.id, { onDelete: "cascade" })
      .notNull(),
    queuedAt: timestamp("queued_at", { mode: "date", withTimezone: true })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    /** Fractional Index: oldest first unless moved. */
    order: varcharCollateC("order").notNull(),
    state: text("state")
      .$type<PostingQueueEntryState>()
      .notNull()
      .default("queued"),
    /** The Posting Slot it claimed (a UK wall-clock time, as an instant). */
    claimedSlot: timestamp("claimed_slot", {
      mode: "date",
      withTimezone: true,
    }),
    claimedAt: timestamp("claimed_at", { mode: "date", withTimezone: true }),
    youtubeFailures: integer("youtube_failures").notNull().default(0),
    tiktokFailures: integer("tiktok_failures").notNull().default(0),
    lastFailureReason: text("last_failure_reason"),
    /** When it left the queue: Posted, Failed or removed. */
    endedAt: timestamp("ended_at", { mode: "date", withTimezone: true }),
  },
  (table) => [
    uniqueIndex("posting_queue_entry_one_live_per_video_uniq")
      .on(table.videoId)
      .where(sql`${table.state} IN ('queued', 'posting', 'held')`),
    uniqueIndex("posting_queue_entry_claimed_slot_uniq").on(table.claimedSlot),
    index("posting_queue_entry_ended_at_idx").on(table.endedAt),
    // Mirrors POSTING_QUEUE_ENTRY_STATES.
    check(
      "posting_queue_entry_state_valid",
      sql`${table.state} IN ('queued', 'posting', 'posted', 'held', 'failed', 'removed')`
    ),
  ]
);

export const chapters = createTable(
  "chapter",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    lineageId: varchar("lineage_id", { length: 255 })
      .notNull()
      .default(sql`gen_random_uuid()::text`),
    videoId: varchar("video_id", { length: 255 })
      .references(() => videos.id, { onDelete: "cascade" })
      .notNull(),
    name: text("name").notNull(),
    order: varcharCollateC("order").notNull(),
    archived: boolean("archived").notNull().default(false),
    rev: integer("rev").notNull().default(0),
    createdAt: timestamp("created_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    // Same FK-indexing gap as clip.video_id — resolving a Video's chapters
    // otherwise seq-scans the whole chapter table once per Video.
    index("chapter_video_id_idx").on(table.videoId),
  ]
);

/**
 * Clip Mockup — one still image and one spoken line planned for a moment of a
 * Video's timeline, keyed among its Clips and Chapters (ADR 0066, mattpocock/personal-wiki#1048).
 *
 * A Video's Clip Mockups, in order, are its Animatic — there is no Animatic
 * record, the name is for the playback and nothing else.
 *
 * Internal like `videos.script`: copied into version snapshots and
 * into a duplicated Video, but NEVER emitted into the shipped course.json.
 *
 * `imagePath` is relative to `{CLIP_MOCKUP_DIR}/{video.lineageId}/`, the way a
 * Video File's path is relative to its own directory. Resolving it needs the
 * VIDEO row (for its lineageId), not this one — and it needs a machine, so the
 * resolution lives in apps/local, never here.
 */
export const clipMockups = createTable(
  "clip_mockup",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    lineageId: varchar("lineage_id", { length: 255 })
      .notNull()
      .default(sql`gen_random_uuid()::text`),
    videoId: varchar("video_id", { length: 255 })
      .references(() => videos.id, { onDelete: "cascade" })
      .notNull(),
    chapterId: varchar("chapter_id", { length: 255 }).references(
      () => chapters.id,
      { onDelete: "set null" }
    ),
    // The spoken line. NOT NULL with no default on purpose: a Clip Mockup with
    // no line is not a thing, and there are no silent holds.
    line: text("line").notNull(),
    // Relative to the Clip Mockup directory for this Video's lineageId — never
    // an absolute path, and never a path into the authoring agent's scratch
    // folder. The CVM keeps its own copy of the frame.
    imagePath: text("image_path").notNull(),
    // The synthesised speech for `line`: a WAV beside the frame, and relative
    // to the same `{CLIP_MOCKUP_DIR}/{video.lineageId}/` directory. Named by a
    // hash of the line, the voice and the model, so two Clip Mockups that say
    // the same words share one file. NULL until the voice is made: set exactly
    // when `voiceStatus` is 'ready' (migration 0030 relaxed the NOT NULL).
    audioPath: text("audio_path"),
    // Seconds of speech for `line`, measured off the synthesised audio — a
    // FLOAT, not whole seconds: it is summed across a whole Animatic to
    // estimate a Lesson's run time, and rounding each line would drift by
    // minutes. NULL alongside `audioPath` — the voice and its measured length
    // are written as one.
    durationSeconds: doublePrecision("duration_seconds"),
    // Where the voice for `line` stands — see features/clip-mockups/
    // voice-status.ts. Defaults to 'ready' because every row written before
    // migration 0030 was voiced before it was saved.
    voiceStatus: text("voice_status")
      .$type<ClipMockupVoiceStatus>()
      .notNull()
      .default("ready"),
    // Why the voice failed, when `voiceStatus` is 'failed'. NULL otherwise.
    voiceError: text("voice_error"),
    order: varcharCollateC("order").notNull(),
    archived: boolean("archived").notNull().default(false),
    rev: integer("rev").notNull().default(0),
    createdAt: timestamp("created_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    // Same FK-indexing gap as chapter.video_id — resolving a Video's Clip Mockups
    // otherwise seq-scans the whole clip_mockup table once per Video.
    index("clip_mockup_video_id_idx").on(table.videoId),
    index("clip_mockup_chapter_id_idx").on(table.chapterId),
    index("clip_mockup_pending_voice_video_id_order_idx")
      .on(table.videoId, table.order)
      .where(sql`${table.voiceStatus} = 'pending' AND NOT ${table.archived}`),
    // Mirrors CLIP_MOCKUP_VOICE_STATUSES (features/clip-mockups/voice-status.ts).
    check(
      "clip_mockup_voice_status_valid",
      sql`${table.voiceStatus} IN ('pending', 'ready', 'failed')`
    ),
  ]
);

/**
 * Clip Mockup Comment — a note the author pins to ONE Clip Mockup or ONE
 * Chapter, the way a comment is pinned to a passage in a Google Doc. It is for
 * the filming day: the teleprompter shows it under the line or Chapter it hangs
 * off, and an agent reads it through `cvm clip-mockup-comment list`.
 *
 * EXACTLY ONE PARENT. `clipMockupId` and `chapterId` are both nullable and the
 * CHECK below demands that exactly one is set — two tables would double every
 * verb for a row that is otherwise identical. The database's own CHECK still
 * counts the retired third parent column until the contract migration drops
 * it; nothing writes that column.
 *
 * `videoId` is DENORMALISED from the parent, and only the service writes it —
 * never a caller. It is what the Draft guard and the one-query read per Video
 * key on.
 *
 * NO AUTHOR. The CVM has no users, so a comment has a body and nothing that
 * says who wrote it.
 *
 * Internal like its parents: copied into version snapshots and into a
 * duplicated Video (re-pointed at the copied parent), NEVER emitted into the
 * shipped course.json. Deleting one is a real DELETE, not an Archive — a
 * comment is a passing note, and nothing reads an old one.
 */
export const clipMockupComments = createTable(
  "clip_mockup_comment",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    videoId: varchar("video_id", { length: 255 })
      .references(() => videos.id, { onDelete: "cascade" })
      .notNull(),
    clipMockupId: varchar("clip_mockup_id", { length: 255 }).references(
      () => clipMockups.id,
      { onDelete: "cascade" }
    ),
    chapterId: varchar("chapter_id", { length: 255 }).references(
      () => chapters.id,
      { onDelete: "cascade" }
    ),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: timestamp("updated_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("clip_mockup_comment_video_id_idx").on(table.videoId),
    index("clip_mockup_comment_clip_mockup_id_idx").on(table.clipMockupId),
    index("clip_mockup_comment_chapter_id_idx").on(table.chapterId),
    check(
      "clip_mockup_comment_one_parent",
      sql`num_nonnulls(${table.clipMockupId}, ${table.chapterId}) = 1`
    ),
  ]
);

export const chapterLearningGoals = createTable(
  "chapter_learning_goal",
  {
    chapterId: varchar("chapter_id", { length: 255 })
      .notNull()
      .references(() => chapters.id, { onDelete: "cascade" }),
    learningGoalId: varchar("learning_goal_id", { length: 255 })
      .notNull()
      .references(() => learningGoals.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.chapterId, table.learningGoalId] }),
    index("chapter_learning_goal_learning_goal_id_idx").on(
      table.learningGoalId
    ),
  ]
);

export const learningGoalDependencies = createTable(
  "learning_goal_dependency",
  {
    dependentId: varchar("dependent_id", { length: 255 })
      .notNull()
      .references(() => learningGoals.id, { onDelete: "cascade" }),
    prerequisiteId: varchar("prerequisite_id", { length: 255 })
      .notNull()
      .references(() => learningGoals.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    primaryKey({ columns: [table.dependentId, table.prerequisiteId] }),
    check(
      "learning_goal_dependency_not_self",
      sql`${table.dependentId} <> ${table.prerequisiteId}`
    ),
    index("learning_goal_dependency_prerequisite_id_idx").on(
      table.prerequisiteId
    ),
  ]
);

export const planningDiagrams = createTable("planning_diagram", {
  id: varchar("id", { length: 255 })
    .notNull()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  courseId: varchar("course_id", { length: 255 })
    .notNull()
    .unique("planning_diagram_course_id_uniq")
    .references(() => courses.id, { onDelete: "cascade" }),
  document: jsonb("document").$type<unknown>().notNull(),
  rev: integer("rev").notNull().default(0),
  updatedAt: timestamp("updated_at", {
    mode: "date",
    withTimezone: true,
  })
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

export const diagramLayoutRows = createTable(
  "diagram_layout",
  {
    courseId: varchar("course_id", { length: 255 })
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    kind: text("kind").$type<LayoutKind>().notNull(),
    lineageId: varchar("lineage_id", { length: 255 }).notNull(),
    dependentLineageId: varchar("dependent_lineage_id", { length: 255 })
      .notNull()
      .default(""),
    x: doublePrecision("x"),
    y: doublePrecision("y"),
    w: doublePrecision("w"),
    h: doublePrecision("h"),
    colour: text("colour"),
    look: jsonb("look").$type<ArrowLook>(),
    updatedAt: timestamp("updated_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    primaryKey({
      columns: [
        table.courseId,
        table.kind,
        table.lineageId,
        table.dependentLineageId,
      ],
    }),
    check(
      "diagram_layout_kind_valid",
      sql`${table.kind} IN ('goal', 'lesson', 'section', 'bend')`
    ),
    check(
      "diagram_layout_box_has_geometry",
      sql`${table.kind} IN ('section', 'bend') OR (${table.x} IS NOT NULL AND ${table.y} IS NOT NULL AND ${table.w} IS NOT NULL AND ${table.h} IS NOT NULL)`
    ),
    check(
      "diagram_layout_bend_has_look",
      sql`(${table.kind} = 'bend') = (${table.look} IS NOT NULL AND ${table.dependentLineageId} <> '')`
    ),
  ]
);

export type LayoutKind = "goal" | "lesson" | "section" | "bend";

export interface ArrowLook {
  kind: "arc" | "elbow";
  bend: number;
  elbowMidPoint: number;
}

export namespace DB {
  export interface Clip extends Omit<InferSelectModel<typeof clips>, "id"> {
    id: DatabaseId;
  }

  export interface Chapter extends Omit<
    InferSelectModel<typeof chapters>,
    "id"
  > {
    id: DatabaseId;
  }

  export interface ClipWebLink extends Omit<
    InferSelectModel<typeof clipWebLinks>,
    "id" | "clipId"
  > {
    id: DatabaseId;
    clipId: DatabaseId;
  }

  export interface ClipTranscriptWord extends Omit<
    InferSelectModel<typeof clipTranscriptWords>,
    "id" | "clipId"
  > {
    id: DatabaseId;
    clipId: DatabaseId;
  }

  export interface Overlay extends Omit<
    InferSelectModel<typeof overlays>,
    "id" | "clipId"
  > {
    id: DatabaseId;
    clipId: DatabaseId;
  }
}

export const clipsRelations = relations(clips, ({ one, many }) => ({
  video: one(videos, { fields: [clips.videoId], references: [videos.id] }),
  diagramSnapshot: one(diagramSnapshots, {
    fields: [clips.diagramSnapshotId],
    references: [diagramSnapshots.id],
  }),
  webLinks: many(clipWebLinks),
  transcriptWords: many(clipTranscriptWords),
  overlays: many(overlays),
  layers: many(clipLayers),
  agentSessionEntries: many(agentSessionEntries),
  recordingSession: one(recordingSessions, {
    fields: [clips.recordingSessionId],
    references: [recordingSessions.id],
  }),
}));

export const recordingSessionsRelations = relations(
  recordingSessions,
  ({ one, many }) => ({
    video: one(videos, {
      fields: [recordingSessions.videoId],
      references: [videos.id],
    }),
    sceneEvents: many(recordingSessionSceneEvents),
    clips: many(clips),
    micEq: one(micEqSettings, {
      fields: [recordingSessions.micEqSettingId],
      references: [micEqSettings.id],
    }),
  })
);

export const recordingSessionSceneEventsRelations = relations(
  recordingSessionSceneEvents,
  ({ one }) => ({
    recordingSession: one(recordingSessions, {
      fields: [recordingSessionSceneEvents.recordingSessionId],
      references: [recordingSessions.id],
    }),
  })
);

export const clipLayersRelations = relations(clipLayers, ({ one }) => ({
  clip: one(clips, {
    fields: [clipLayers.clipId],
    references: [clips.id],
  }),
}));

export const overlaysRelations = relations(overlays, ({ one }) => ({
  clip: one(clips, {
    fields: [overlays.clipId],
    references: [clips.id],
  }),
}));

export const clipWebLinksRelations = relations(clipWebLinks, ({ one }) => ({
  clip: one(clips, {
    fields: [clipWebLinks.clipId],
    references: [clips.id],
  }),
}));

export const agentSessionsRelations = relations(agentSessions, ({ many }) => ({
  entries: many(agentSessionEntries),
}));

export const agentSessionEntriesRelations = relations(
  agentSessionEntries,
  ({ one }) => ({
    agentSession: one(agentSessions, {
      fields: [agentSessionEntries.agentSessionId],
      references: [agentSessions.id],
    }),
    clip: one(clips, {
      fields: [agentSessionEntries.clipId],
      references: [clips.id],
    }),
  })
);

export const clipTranscriptWordsRelations = relations(
  clipTranscriptWords,
  ({ one }) => ({
    clip: one(clips, {
      fields: [clipTranscriptWords.clipId],
      references: [clips.id],
    }),
  })
);

export const writerChatsRelations = relations(writerChats, ({ one }) => ({
  video: one(videos, {
    fields: [writerChats.videoId],
    references: [videos.id],
  }),
}));

export const videoPostsRelations = relations(videoPosts, ({ one }) => ({
  video: one(videos, {
    fields: [videoPosts.videoId],
    references: [videos.id],
  }),
}));

export const chaptersRelations = relations(chapters, ({ one, many }) => ({
  video: one(videos, {
    fields: [chapters.videoId],
    references: [videos.id],
  }),
  chapterLearningGoals: many(chapterLearningGoals),
}));

export const chapterLearningGoalsRelations = relations(
  chapterLearningGoals,
  ({ one }) => ({
    chapter: one(chapters, {
      fields: [chapterLearningGoals.chapterId],
      references: [chapters.id],
    }),
    learningGoal: one(learningGoals, {
      fields: [chapterLearningGoals.learningGoalId],
      references: [learningGoals.id],
    }),
  })
);

export const pitchesRelations = relations(pitches, ({ many }) => ({
  videos: many(videos),
}));

export const clipMockupsRelations = relations(clipMockups, ({ one, many }) => ({
  video: one(videos, {
    fields: [clipMockups.videoId],
    references: [videos.id],
  }),
  comments: many(clipMockupComments),
}));

export const clipMockupCommentsRelations = relations(
  clipMockupComments,
  ({ one }) => ({
    video: one(videos, {
      fields: [clipMockupComments.videoId],
      references: [videos.id],
    }),
    clipMockup: one(clipMockups, {
      fields: [clipMockupComments.clipMockupId],
      references: [clipMockups.id],
    }),
    chapter: one(chapters, {
      fields: [clipMockupComments.chapterId],
      references: [chapters.id],
    }),
  })
);

export const videosRelations = relations(videos, ({ one, many }) => ({
  lesson: one(lessons, { fields: [videos.lessonId], references: [lessons.id] }),
  pitch: one(pitches, { fields: [videos.pitchId], references: [pitches.id] }),
  clips: many(clips),
  chapters: many(chapters),
  thumbnails: many(thumbnails),
  clipMockups: many(clipMockups),
  clipMockupComments: many(clipMockupComments),
  videoPosts: many(videoPosts),
  recordingSessions: many(recordingSessions),
}));

export const lessonsRelations = relations(lessons, ({ one, many }) => ({
  section: one(sections, {
    fields: [lessons.sectionId],
    references: [sections.id],
  }),
  videos: many(videos),
  learningGoals: many(learningGoals),
}));

export const learningGoalsRelations = relations(
  learningGoals,
  ({ one, many }) => ({
    commit: one(commits, {
      fields: [learningGoals.commitId],
      references: [commits.id],
    }),
    lesson: one(lessons, {
      fields: [learningGoals.lessonId],
      references: [lessons.id],
    }),
    chapterLearningGoals: many(chapterLearningGoals),
  })
);

export const sectionsRelations = relations(sections, ({ one, many }) => ({
  commit: one(commits, {
    fields: [sections.commitId],
    references: [commits.id],
  }),
  lessons: many(lessons),
}));

export const commitsRelations = relations(commits, ({ one, many }) => ({
  repo: one(courses, {
    fields: [commits.repoId],
    references: [courses.id],
  }),
  madeBy: one(users, {
    fields: [commits.madeById],
    references: [users.id],
  }),
  parents: many(commitParents, { relationName: "commitParents" }),
  sections: many(sections),
  learningGoals: many(learningGoals),
}));

export const commitParentsRelations = relations(commitParents, ({ one }) => ({
  commit: one(commits, {
    fields: [commitParents.commitId],
    references: [commits.id],
    relationName: "commitParents",
  }),
}));

export const branchesRelations = relations(branches, ({ one }) => ({
  owner: one(users, {
    fields: [branches.ownerId],
    references: [users.id],
  }),
}));

export const coursesRelations = relations(courses, ({ many }) => ({
  versions: many(commits),
}));

export { youtubeAuth, aiHeroAuth, dropboxAuth } from "./schema-auth.js";
export { apiTokens } from "./schema-api-token.js";
export { users } from "./schema-user.js";

export const courseMembers = createTable(
  "course_member",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    courseId: varchar("course_id", { length: 255 }).notNull(),
    userId: varchar("user_id", { length: 255 }).notNull(),
    canMerge: boolean("can_merge").notNull().default(false),
    canPublish: boolean("can_publish").notNull().default(false),
    grantedById: varchar("granted_by_id", { length: 255 }).notNull(),
    grantedAt: timestamp("granted_at", { mode: "date", withTimezone: true })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    foreignKey({
      name: "course_member_course_fk",
      columns: [table.courseId],
      foreignColumns: [courses.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "course_member_user_fk",
      columns: [table.userId],
      foreignColumns: [users.id],
    }),
    foreignKey({
      name: "course_member_granted_by_fk",
      columns: [table.grantedById],
      foreignColumns: [users.id],
    }),
    uniqueIndex("course_member_course_user_uniq").on(
      table.courseId,
      table.userId
    ),
    index("course_member_user_id_idx").on(table.userId),
  ]
);
export { logins, loginRequests, loginLinks } from "./schema-login.js";
export { edits } from "./schema-edit.js";
export {
  jobs,
  jobEvents,
  sidecarLease,
  JOB_STATUSES,
  FINISHED_JOB_STATUSES,
  type JobStatus,
} from "./schema-jobs.js";

// Global links table for article writing
export const links = createTable("link", {
  id: varchar("id", { length: 255 })
    .notNull()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  title: text("title").notNull(),
  url: text("url").notNull().unique(),
  description: text("description"),
  createdAt: timestamp("created_at", {
    mode: "date",
    withTimezone: true,
  })
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp("updated_at", {
    mode: "date",
    withTimezone: true,
  })
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

export const diagrams = createTable(
  "diagram",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name: text("name").notNull().default("Untitled 1"),
    headScene: jsonb("head_scene"),
    archived: boolean("archived").notNull().default(false),
    searchText: text("search_text"),
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      sql`to_tsvector('english', coalesce(search_text, ''))`
    ),
    createdAt: timestamp("created_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: timestamp("updated_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("diagram_search_vector_idx").using("gin", table.searchVector),
  ]
);

export const diagramSnapshots = createTable(
  "diagram_snapshot",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    diagramId: varchar("diagram_id", { length: 255 })
      .notNull()
      .references(() => diagrams.id, { onDelete: "cascade" }),
    scene: jsonb("scene").notNull(),
    contentHash: varchar("content_hash", { length: 255 }).notNull(),
    preserved: boolean("preserved").notNull().default(false),
    archived: boolean("archived").notNull().default(false),
    searchText: text("search_text"),
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      sql`to_tsvector('english', coalesce(search_text, ''))`
    ),
    createdAt: timestamp("created_at", {
      mode: "date",
      withTimezone: true,
    })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("diagram_snapshot_diagram_id_content_hash_idx").on(
      table.diagramId,
      table.contentHash
    ),
    index("diagram_snapshot_search_vector_idx").using(
      "gin",
      table.searchVector
    ),
  ]
);

/**
 * A Component (see GLOSSARY.md) is NOT a Diagram, so it diverges deliberately
 * from the `diagram` / `diagram_snapshot` conventions: no `archived` (delete is
 * a hard DELETE — nothing references a component), no `updatedAt` (immutable),
 * no search vector (name-substring only), no indexes and no relations block.
 * Rationale lives in `db-diagram-component-operations.server.ts`.
 */
export const diagramComponents = createTable("diagram_component", {
  id: varchar("id", { length: 255 })
    .notNull()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  sceneFragment: jsonb("scene_fragment").notNull(),
  createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  // Recency of USE, not creation. Non-null and defaulting to creation time, so
  // a never-used component sorts by its birth and the ORDER BY stays a single
  // bare column with no COALESCE. Only insertion bumps it; rename does not,
  // because curation is not use.
  lastUsedAt: timestamp("last_used_at", { mode: "date", withTimezone: true })
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

export const diagramSnapshotsRelations = relations(
  diagramSnapshots,
  ({ one, many }) => ({
    diagram: one(diagrams, {
      fields: [diagramSnapshots.diagramId],
      references: [diagrams.id],
    }),
    clips: many(clips),
  })
);

// Thumbnails table for layered thumbnail compositing
export const thumbnails = createTable("thumbnail", {
  id: varchar("id", { length: 255 })
    .notNull()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  lineageId: varchar("lineage_id", { length: 255 })
    .notNull()
    .default(sql`gen_random_uuid()::text`),
  videoId: varchar("video_id", { length: 255 })
    .references(() => videos.id, { onDelete: "cascade" })
    .notNull(),
  layers: jsonb("layers").notNull(),
  filePath: text("file_path"),
  /**
   * The Thumbnail Diagram: the drawing edited in place on the thumbnail page,
   * a tldraw `document` in the same format as a Diagram's `headScene` (ADR
   * 0060 (mattpocock/personal-wiki#1041)). Drawing only: the face is in `layers`. Null on a Thumbnail saved
   * before Thumbnail Diagrams, which keeps its pasted diagram PNG layer.
   */
  thumbnailDiagram:
    jsonb("thumbnail_diagram").$type<ThumbnailDiagramDocument>(),
  /**
   * The Thumbnail Diagram's text (`extractSceneText`), written with it, so
   * diagram search finds it the way it finds a Diagram. Null with no drawing.
   * No stored vector: the table is small, so search builds it per query.
   */
  diagramSearchText: text("diagram_search_text"),
  /**
   * Where the Thumbnail Diagram's inserted shapes came from, each once, in
   * the order first recorded (ADR 0060, mattpocock/personal-wiki#1041). Only ever added to: see
   * `mergeThumbnailDiagramSources`.
   */
  diagramSources: jsonb("diagram_sources")
    .$type<ThumbnailDiagramSource[]>()
    .notNull()
    .default([]),
  selectedForUpload: boolean("selected_for_upload").notNull().default(false),
  /**
   * Set when the author deletes the Thumbnail: the row and its files stay so
   * a recorded source keeps resolving (ADR 0060, mattpocock/personal-wiki#1041), but it leaves every list.
   */
  archivedAt: timestamp("archived_at", {
    mode: "date",
    withTimezone: true,
  }),
  createdAt: timestamp("created_at", {
    mode: "date",
    withTimezone: true,
  })
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

export const thumbnailsRelations = relations(thumbnails, ({ one }) => ({
  video: one(videos, {
    fields: [thumbnails.videoId],
    references: [videos.id],
  }),
}));
