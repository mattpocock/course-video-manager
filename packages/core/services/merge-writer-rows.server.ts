import { eq, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import {
  chapters,
  clipMockups,
  clips,
  learningGoals,
  lessons,
  sections,
  thumbnails,
  videos,
} from "../db/schema.js";
import type { RowEditKind } from "./edit-log.server.js";
import { type ClipChildField } from "./copy-child-rows.js";
import {
  loadVersionTree,
  type VersionTree,
  type VersionTreeVideo,
} from "./db-version-copy.server.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import { now } from "../features/time/clock.js";
import type { Database } from "./drizzle-service.server.js";
import { bumpRev, type RevNoun } from "./stale-write-guard.server.js";
import {
  entityKey,
  type TreeEntity,
  type TreeEntityKind,
  type TreeSnapshot,
} from "./tree-diff.js";

export const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export type Values = Readonly<Record<string, unknown>>;

export const assign = <V extends object>(target: V, values: Values): V => {
  for (const [key, value] of Object.entries(values)) {
    Reflect.set(target, key, value);
  }
  return target;
};

export const CLIP_CHILD_FIELDS: ReadonlyArray<ClipChildField> = [
  "webLinks",
  "transcriptWords",
  "overlays",
  "layers",
  "agentSessionEntries",
];

export const isOwnedField = (kind: string, field: string): boolean =>
  kind === "clip"
    ? CLIP_CHILD_FIELDS.some((f) => f === field)
    : kind === "video" && field === "clipMockupComments";

export const isClipChildField = (field: string): field is ClipChildField =>
  CLIP_CHILD_FIELDS.some((f) => f === field);

export const PARENT_COLUMN: Record<TreeEntityKind, string | null> = {
  section: null,
  lesson: "sectionId",
  video: "lessonId",
  learningGoal: "lessonId",
  clip: "videoId",
  chapter: "videoId",
  clipMockup: "videoId",
  thumbnail: "videoId",
};

export const PARENT_KIND: Record<TreeEntityKind, TreeEntityKind | null> = {
  section: null,
  lesson: "section",
  video: "lesson",
  learningGoal: "lesson",
  clip: "video",
  chapter: "video",
  clipMockup: "video",
  thumbnail: "video",
};

export const EDIT_KIND: Record<TreeEntityKind, RowEditKind> = {
  section: "section",
  lesson: "lesson",
  video: "video",
  learningGoal: "learning-goal",
  clip: "clip",
  chapter: "chapter",
  clipMockup: "clip-mockup",
  thumbnail: "thumbnail",
};

const REV_NOUN: Record<TreeEntityKind, RevNoun | null> = {
  section: "section",
  lesson: "lesson",
  video: "video",
  learningGoal: null,
  clip: null,
  chapter: "chapter",
  clipMockup: "clipMockup",
  thumbnail: null,
};

export const updateRow = (
  tx: Database,
  kind: TreeEntityKind,
  id: string,
  values: Values
) =>
  Effect.gen(function* () {
    const noun = REV_NOUN[kind];
    if (noun !== null) yield* bumpRev(tx, noun, id, "unchecked");
    yield* tryDb(async () => {
      switch (kind) {
        case "section":
          return tx
            .update(sections)
            .set(assign<PgUpdateSetSource<typeof sections>>({}, values))
            .where(eq(sections.id, id));
        case "lesson":
          return tx
            .update(lessons)
            .set(assign<PgUpdateSetSource<typeof lessons>>({}, values))
            .where(eq(lessons.id, id));
        case "video":
          return tx
            .update(videos)
            .set(
              assign<PgUpdateSetSource<typeof videos>>(
                { updatedAt: sql`now()` },
                values
              )
            )
            .where(eq(videos.id, id));
        case "learningGoal":
          return tx
            .update(learningGoals)
            .set(assign<PgUpdateSetSource<typeof learningGoals>>({}, values))
            .where(eq(learningGoals.id, id));
        case "clip":
          return tx
            .update(clips)
            .set(assign<PgUpdateSetSource<typeof clips>>({}, values))
            .where(eq(clips.id, id));
        case "chapter":
          return tx
            .update(chapters)
            .set(assign<PgUpdateSetSource<typeof chapters>>({}, values))
            .where(eq(chapters.id, id));
        case "clipMockup":
          return tx
            .update(clipMockups)
            .set(assign<PgUpdateSetSource<typeof clipMockups>>({}, values))
            .where(eq(clipMockups.id, id));
        case "thumbnail":
          return tx
            .update(thumbnails)
            .set(assign<PgUpdateSetSource<typeof thumbnails>>({}, values))
            .where(eq(thumbnails.id, id));
      }
    });
  });

export const archivedValues = (
  kind: TreeEntityKind,
  archived: boolean
): Values =>
  kind === "section" || kind === "thumbnail"
    ? { archivedAt: archived ? now() : null }
    : { archived };

export type SectionSource = VersionTree[number];
export type LessonSource = SectionSource["lessons"][number];
export type GoalSource = typeof learningGoals.$inferSelect;
export type ClipSource = VersionTreeVideo["clips"][number];
export type CommentSource = VersionTreeVideo["clipMockupComments"][number];

export interface Source {
  readonly rows: ReadonlyMap<string, object>;
  readonly sections: ReadonlyMap<string, SectionSource>;
  readonly lessons: ReadonlyMap<string, LessonSource>;
  readonly videos: ReadonlyMap<string, VersionTreeVideo>;
  readonly goals: ReadonlyMap<string, GoalSource>;
  readonly clips: ReadonlyMap<string, ClipSource>;
  readonly comments: ReadonlyMap<string, ReadonlyArray<CommentSource>>;
}

export const loadSource = (tx: Database, versionId: string) =>
  Effect.gen(function* () {
    const tree = yield* loadVersionTree(tx, versionId);
    const goals = yield* tryDb(() =>
      tx
        .select()
        .from(learningGoals)
        .where(eq(learningGoals.commitId, versionId))
    );
    const lessonRows = tree.flatMap((s) => s.lessons);
    const videoRows = lessonRows.flatMap((l) => l.videos);
    const byId = <R extends { id: string }>(rows: ReadonlyArray<R>) =>
      new Map(rows.map((row) => [row.id, row] as const));
    const rows = new Map<string, object>([
      ...byId(tree),
      ...byId(lessonRows),
      ...byId(videoRows),
      ...byId(goals),
      ...byId(videoRows.flatMap((v) => v.clips)),
      ...byId(videoRows.flatMap((v) => v.chapters)),
      ...byId(videoRows.flatMap((v) => v.clipMockups)),
      ...byId(videoRows.flatMap((v) => v.thumbnails)),
    ]);
    const source: Source = {
      rows,
      sections: byId(tree),
      lessons: byId(lessonRows),
      videos: byId(videoRows),
      goals: byId(goals),
      clips: byId(videoRows.flatMap((v) => v.clips)),
      comments: new Map(videoRows.map((v) => [v.id, v.clipMockupComments])),
    };
    return source;
  });

export const sourceRow = (source: Source, id: string) =>
  Effect.fromNullable(source.rows.get(id)).pipe(
    Effect.orDieWith(
      () => new Error(`The Merge writer has no source row ${id} to take`)
    )
  );

export const byKey = (tree: TreeSnapshot) => {
  const map = new Map<string, TreeEntity>();
  for (const e of tree.entities) {
    const key = entityKey(e.kind, e.lineageId);
    const held = map.get(key);
    if (held === undefined || (!held.live && e.live)) map.set(key, e);
  }
  return map;
};

export const KIND_ORDER: ReadonlyArray<TreeEntityKind> = [
  "section",
  "lesson",
  "video",
  "learningGoal",
  "clip",
  "chapter",
  "clipMockup",
  "thumbnail",
];

export const CHILD_KINDS: ReadonlySet<TreeEntityKind> = new Set([
  "clip",
  "chapter",
  "clipMockup",
  "thumbnail",
]);

export interface Plan {
  readonly draftId: string;
  readonly ours: TreeSnapshot;
  readonly theirs: TreeSnapshot;
  readonly merged: TreeSnapshot;
  readonly source: Source;
}

export const createIds = (draft: TreeSnapshot) => {
  const ids = new Map<string, string>();
  for (const [key, e] of byKey(draft)) ids.set(key, e.id);
  return ids;
};

export const parentIdOf = (
  ids: ReadonlyMap<string, string>,
  entity: TreeEntity
): string | null => {
  const kind = PARENT_KIND[entity.kind];
  if (kind === null || entity.parent === null) return null;
  return ids.get(entityKey(kind, entity.parent)) ?? null;
};

export const fieldValues = (
  plan: Plan,
  entity: TreeEntity,
  current: TreeEntity | undefined
) =>
  Effect.gen(function* () {
    const theirs = byKey(plan.theirs).get(
      entityKey(entity.kind, entity.lineageId)
    );
    const values: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(entity.fields)) {
      if (isOwnedField(entity.kind, field)) continue;
      if (current !== undefined && current.fields[field] === value) continue;
      if (theirs !== undefined && theirs.fields[field] === value) {
        const row = yield* sourceRow(plan.source, theirs.id);
        values[field] = Reflect.get(row, field);
        continue;
      }
      const parsed: unknown = JSON.parse(value);
      values[field] = parsed;
    }
    return values;
  });

export const insertTopLevel = (
  tx: Database,
  plan: Plan,
  entity: TreeEntity,
  parentId: string | null
) =>
  Effect.gen(function* () {
    const id = crypto.randomUUID();
    const theirs = byKey(plan.theirs).get(
      entityKey(entity.kind, entity.lineageId)
    );
    if (theirs === undefined) {
      return yield* Effect.die(
        new Error(
          `The Merge writer has no source for ${entity.kind} ${entity.lineageId}`
        )
      );
    }
    switch (entity.kind) {
      case "section": {
        const found = plan.source.sections.get(theirs.id);
        if (found === undefined) break;
        const { id: _id, lessons: _lessons, ...row } = found;
        yield* tryDb(() =>
          tx.insert(sections).values({
            ...row,
            id,
            commitId: plan.draftId,
            previousCommitSectionId: null,
          })
        );
        return id;
      }
      case "lesson": {
        const found = plan.source.lessons.get(theirs.id);
        if (found === undefined || parentId === null) break;
        const { id: _id, videos: _videos, ...row } = found;
        yield* tryDb(() =>
          tx.insert(lessons).values({
            ...row,
            id,
            sectionId: parentId,
            previousCommitLessonId: null,
            dependencies: null,
          })
        );
        return id;
      }
      case "video": {
        const found = plan.source.videos.get(theirs.id);
        if (found === undefined) break;
        const {
          id: _id,
          clips: _clips,
          chapters: _chapters,
          clipMockups: _clipMockups,
          clipMockupComments: _comments,
          thumbnails: _thumbnails,
          ...row
        } = found;
        yield* tryDb(() =>
          tx.insert(videos).values({ ...row, id, lessonId: parentId })
        );
        return id;
      }
      case "learningGoal": {
        const found = plan.source.goals.get(theirs.id);
        if (found === undefined) break;
        const { id: _id, ...row } = found;
        yield* tryDb(() =>
          tx.insert(learningGoals).values({
            ...row,
            id,
            commitId: plan.draftId,
            lessonId: parentId,
            sectionId: null,
          })
        );
        return id;
      }
      case "clip":
      case "chapter":
      case "clipMockup":
      case "thumbnail":
        break;
    }
    return yield* Effect.die(
      new Error(
        `The Merge writer cannot insert ${entity.kind} ${entity.lineageId}`
      )
    );
  });

export const positionValues = (
  entity: TreeEntity,
  current: TreeEntity | undefined,
  parentId: string | null
): Values => {
  const column = PARENT_COLUMN[entity.kind];
  const values: Record<string, unknown> = {};
  if (current === undefined || current.parent !== entity.parent) {
    if (column !== null) values[column] = parentId;
  }
  if (
    entity.order !== null &&
    (current === undefined || current.order !== entity.order)
  ) {
    values["order"] = entity.order;
  }
  return values;
};
