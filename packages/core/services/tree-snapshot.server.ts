import { and, eq, getTableColumns, inArray, isNull, or } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import {
  agentSessionEntries,
  chapterLearningGoals,
  chapters,
  clipLayers,
  clipMockupComments,
  clipMockups,
  clips,
  clipTranscriptWords,
  clipWebLinks,
  learningGoalDependencies,
  learningGoals,
  lessons,
  overlays,
  sections,
  thumbnails,
  videos,
} from "../db/schema.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import type { Database } from "./drizzle-service.server.js";
import type {
  TreeEntity,
  TreeEntityKind,
  TreeRelation,
  TreeSnapshot,
} from "./tree-diff.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

type Columns = Readonly<Record<string, unknown>>;

const BOOKKEEPING = ["id", "lineageId", "rev", "createdAt", "updatedAt"];

const LINK = "the link to the Draft or Commit itself";
const ORDER = "compared as a move, among its siblings";
const ARCHIVED = "compared as added or archived";
const PARENT = "compared as a move, to another parent";

const NOT_FIELDS: Record<
  TreeEntityKind,
  { readonly table: PgTable; readonly why: Readonly<Record<string, string>> }
> = {
  section: {
    table: sections,
    why: {
      commitId: LINK,
      previousCommitSectionId: "points at the parent Commit's row",
      order: ORDER,
      archivedAt: ARCHIVED,
    },
  },
  lesson: {
    table: lessons,
    why: {
      sectionId: PARENT,
      previousCommitLessonId: "points at the parent Commit's row",
      dependencies: "compared as Lesson Dependency relations, by Lineage",
      order: ORDER,
      archived: ARCHIVED,
    },
  },
  learningGoal: {
    table: learningGoals,
    why: {
      commitId: LINK,
      lessonId: PARENT,
      sectionId: "retired: a goal's Section is its Lesson's (ADR 0063)",
      order: ORDER,
      archived: ARCHIVED,
    },
  },
  video: { table: videos, why: { lessonId: PARENT, archived: ARCHIVED } },
  clip: {
    table: clips,
    why: { videoId: PARENT, order: ORDER, archived: ARCHIVED },
  },
  chapter: {
    table: chapters,
    why: { videoId: PARENT, order: ORDER, archived: ARCHIVED },
  },
  clipMockup: {
    table: clipMockups,
    why: {
      videoId: PARENT,
      chapterId:
        "unread since ADR 0066 (its Chapter is the one above it); copies leave it NULL",
      order: ORDER,
      archived: ARCHIVED,
    },
  },
  thumbnail: {
    table: thumbnails,
    why: {
      videoId: PARENT,
      diagramSources: "a copy records its original as a source",
      archivedAt: ARCHIVED,
    },
  },
};

export const comparedFields = (kind: TreeEntityKind): string[] => {
  const { table, why } = NOT_FIELDS[kind];
  return Object.keys(getTableColumns(table)).filter(
    (key) => !BOOKKEEPING.includes(key) && !(key in why)
  );
};

interface RawEntity {
  readonly kind: TreeEntityKind;
  readonly id: string;
  readonly lineageId: string;
  readonly parentId: string | null;
  readonly order: string | number | null;
  readonly live: boolean;
  readonly label: string;
  readonly columns: Columns;
}

const OWNED_FIELDS = [
  ["layers", "clip"],
  ["overlays", "clip"],
  ["transcriptWords", "clip"],
  ["webLinks", "clip"],
  ["agentSessionEntries", "clip"],
  ["clipMockupComments", "video"],
] as const;

type OwnedField = (typeof OWNED_FIELDS)[number][0];

interface OwnedRow {
  readonly field: OwnedField;
  readonly ownerId: string;
  readonly columns: Columns;
}

const canonical = (value: unknown) => JSON.stringify(value ?? null);

const LABEL_LENGTH = 60;

const labelOf = (text: string) =>
  text.length > LABEL_LENGTH ? `${text.slice(0, LABEL_LENGTH - 1)}…` : text;

const readRows = (db: Database, versionId: string) => {
  const sectionIds = db
    .select({ id: sections.id })
    .from(sections)
    .where(eq(sections.commitId, versionId));
  const lessonIds = db
    .select({ id: lessons.id })
    .from(lessons)
    .where(inArray(lessons.sectionId, sectionIds));
  const videoIds = db
    .select({ id: videos.id })
    .from(videos)
    .where(inArray(videos.lessonId, lessonIds));
  const clipIds = db
    .select({ id: clips.id })
    .from(clips)
    .where(inArray(clips.videoId, videoIds));
  const goalIds = db
    .select({ id: learningGoals.id })
    .from(learningGoals)
    .where(eq(learningGoals.commitId, versionId));
  const chapterIds = db
    .select({ id: chapters.id })
    .from(chapters)
    .where(inArray(chapters.videoId, videoIds));

  return tryDb(async () => {
    const sectionRows = await db
      .select()
      .from(sections)
      .where(eq(sections.commitId, versionId));
    const lessonRows = await db
      .select()
      .from(lessons)
      .where(inArray(lessons.sectionId, sectionIds));
    const goalRows = await db
      .select()
      .from(learningGoals)
      .where(
        or(
          eq(learningGoals.commitId, versionId),
          and(
            isNull(learningGoals.commitId),
            inArray(learningGoals.sectionId, sectionIds)
          )
        )
      );
    const videoRows = await db
      .select()
      .from(videos)
      .where(inArray(videos.lessonId, lessonIds));
    const clipRows = await db
      .select()
      .from(clips)
      .where(inArray(clips.videoId, videoIds));
    const chapterRows = await db
      .select()
      .from(chapters)
      .where(inArray(chapters.videoId, videoIds));
    const mockupRows = await db
      .select()
      .from(clipMockups)
      .where(inArray(clipMockups.videoId, videoIds));
    const thumbnailRows = await db
      .select()
      .from(thumbnails)
      .where(inArray(thumbnails.videoId, videoIds));

    const entities: RawEntity[] = [
      ...sectionRows.map((r) => ({
        kind: "section" as const,
        id: r.id,
        lineageId: r.lineageId,
        parentId: null,
        order: r.order,
        live: r.archivedAt === null,
        label: r.title,
        columns: r,
      })),
      ...lessonRows.map((r) => ({
        kind: "lesson" as const,
        id: r.id,
        lineageId: r.lineageId,
        parentId: r.sectionId,
        order: r.order,
        live: !r.archived,
        label: r.title,
        columns: r,
      })),
      ...goalRows.map((r) => ({
        kind: "learningGoal" as const,
        id: r.id,
        lineageId: r.lineageId,
        parentId: r.lessonId,
        order: r.order,
        live: !r.archived,
        label: r.title,
        columns: r,
      })),
      ...videoRows.map((r) => ({
        kind: "video" as const,
        id: r.id,
        lineageId: r.lineageId,
        parentId: r.lessonId,
        order: null,
        live: !r.archived,
        label: r.title,
        columns: r,
      })),
      ...clipRows.map((r) => ({
        kind: "clip" as const,
        id: r.id,
        lineageId: r.lineageId,
        parentId: r.videoId,
        order: r.order,
        live: !r.archived,
        label: r.text,
        columns: r,
      })),
      ...chapterRows.map((r) => ({
        kind: "chapter" as const,
        id: r.id,
        lineageId: r.lineageId,
        parentId: r.videoId,
        order: r.order,
        live: !r.archived,
        label: r.name,
        columns: r,
      })),
      ...mockupRows.map((r) => ({
        kind: "clipMockup" as const,
        id: r.id,
        lineageId: r.lineageId,
        parentId: r.videoId,
        order: r.order,
        live: !r.archived,
        label: r.line,
        columns: r,
      })),
      ...thumbnailRows.map((r) => ({
        kind: "thumbnail" as const,
        id: r.id,
        lineageId: r.lineageId,
        parentId: r.videoId,
        order: null,
        live: r.archivedAt === null,
        label: "",
        columns: r,
      })),
    ];

    const ownedRows: OwnedRow[] = [
      ...(
        await db
          .select()
          .from(clipLayers)
          .where(inArray(clipLayers.clipId, clipIds))
      ).map((r) => ({
        field: "layers" as const,
        ownerId: r.clipId,
        columns: r,
      })),
      ...(
        await db
          .select()
          .from(overlays)
          .where(inArray(overlays.clipId, clipIds))
      ).map((r) => ({
        field: "overlays" as const,
        ownerId: r.clipId,
        columns: r,
      })),
      ...(
        await db
          .select()
          .from(clipTranscriptWords)
          .where(inArray(clipTranscriptWords.clipId, clipIds))
      ).map((r) => ({
        field: "transcriptWords" as const,
        ownerId: r.clipId,
        columns: r,
      })),
      ...(
        await db
          .select()
          .from(clipWebLinks)
          .where(inArray(clipWebLinks.clipId, clipIds))
      ).map((r) => ({
        field: "webLinks" as const,
        ownerId: r.clipId,
        columns: r,
      })),
      ...(
        await db
          .select()
          .from(agentSessionEntries)
          .where(inArray(agentSessionEntries.clipId, clipIds))
      ).map((r) => ({
        field: "agentSessionEntries" as const,
        ownerId: r.clipId,
        columns: r,
      })),
      ...(
        await db
          .select()
          .from(clipMockupComments)
          .where(inArray(clipMockupComments.videoId, videoIds))
      ).map((r) => ({
        field: "clipMockupComments" as const,
        ownerId: r.videoId,
        columns: r,
      })),
    ];

    const goalDependencies = await db
      .select()
      .from(learningGoalDependencies)
      .where(inArray(learningGoalDependencies.dependentId, goalIds));
    const chapterGoals = await db
      .select()
      .from(chapterLearningGoals)
      .where(inArray(chapterLearningGoals.chapterId, chapterIds));

    return { entities, lessonRows, ownedRows, goalDependencies, chapterGoals };
  });
};

const OWNER_KEYS = ["id", "createdAt", "updatedAt", "clipId", "videoId"];
const OWNED_LINKS = ["clipMockupId", "chapterId"];

const ownedFieldsByOwner = (
  rows: ReadonlyArray<OwnedRow>,
  lineageOf: ReadonlyMap<string, string>
) => {
  const lists = new Map<string, Map<OwnedField, string[]>>();
  for (const row of rows) {
    const columns = Object.fromEntries(
      Object.entries(row.columns)
        .filter(([key]) => !OWNER_KEYS.includes(key))
        .map(([key, value]) => [
          key,
          OWNED_LINKS.includes(key) && typeof value === "string"
            ? (lineageOf.get(value) ?? value)
            : value,
        ])
    );
    const byField = lists.get(row.ownerId) ?? new Map<OwnedField, string[]>();
    byField.set(row.field, [
      ...(byField.get(row.field) ?? []),
      canonical(columns),
    ]);
    lists.set(row.ownerId, byField);
  }
  return lists;
};

export const loadTreeSnapshot = Effect.fn("loadTreeSnapshot")(function* (
  db: Database,
  versionId: string
) {
  const rows = yield* readRows(db, versionId);

  const lineageOf = new Map(rows.entities.map((e) => [e.id, e.lineageId]));
  const ownedFields = ownedFieldsByOwner(rows.ownedRows, lineageOf);

  const entities = rows.entities.map((raw): TreeEntity => {
    const fields: Record<string, string> = {};
    for (const key of comparedFields(raw.kind)) {
      fields[key] = canonical(raw.columns[key]);
    }
    const ownedHere = ownedFields.get(raw.id);
    for (const [field, ownerKind] of OWNED_FIELDS) {
      if (ownerKind !== raw.kind) continue;
      fields[field] = canonical([...(ownedHere?.get(field) ?? [])].sort());
    }
    return {
      kind: raw.kind,
      lineageId: raw.lineageId,
      id: raw.id,
      label: labelOf(raw.label),
      parent:
        raw.parentId === null
          ? null
          : (lineageOf.get(raw.parentId) ?? raw.parentId),
      order: raw.order,
      live: raw.live,
      fields,
    };
  });

  const dependencyIds = [
    ...new Set(rows.lessonRows.flatMap((lesson) => lesson.dependencies ?? [])),
  ].filter((id) => !lineageOf.has(id));
  const elsewhere =
    dependencyIds.length === 0
      ? []
      : yield* tryDb(() =>
          db
            .select({ id: lessons.id, lineageId: lessons.lineageId })
            .from(lessons)
            .where(inArray(lessons.id, dependencyIds))
        );
  const lessonLineageOf = new Map([
    ...lineageOf,
    ...elsewhere.map((row) => [row.id, row.lineageId] as const),
  ]);

  const relation = (
    kind: TreeRelation["kind"],
    fromId: string,
    toId: string,
    lineages: ReadonlyMap<string, string> = lineageOf
  ): TreeRelation[] => {
    const from = lineages.get(fromId);
    const to = lineages.get(toId);
    return from === undefined || to === undefined ? [] : [{ kind, from, to }];
  };

  const relations: TreeRelation[] = [
    ...rows.goalDependencies.flatMap((d) =>
      relation("learningGoalDependency", d.dependentId, d.prerequisiteId)
    ),
    ...rows.lessonRows.flatMap((lesson) =>
      (lesson.dependencies ?? []).flatMap((id) =>
        relation("lessonDependency", lesson.id, id, lessonLineageOf)
      )
    ),
    ...rows.chapterGoals.flatMap((link) =>
      relation("chapterLearningGoal", link.chapterId, link.learningGoalId)
    ),
  ];

  const snapshot: TreeSnapshot = { entities, relations };
  return snapshot;
});
