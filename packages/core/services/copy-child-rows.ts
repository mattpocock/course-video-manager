import type { PgInsertValue, PgTable } from "drizzle-orm/pg-core";
import {
  agentSessionEntries,
  chapterLearningGoals,
  clipLayers,
  clips,
  clipTranscriptWords,
  clipWebLinks,
  learningGoalDependencies,
  learningGoals,
  overlays,
  sections,
} from "../db/schema.js";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Database } from "./drizzle-service.server.js";

/**
 * The rows that hang off a copied Section, Chapter or Clip, shared by every copy
 * path (the Commit's copy, duplicateCourse, the Video copy). Each path
 * makes the new parent ids itself (see `newIdsFor`), then hands the old -> new
 * maps here so the children are re-pointed at the COPY of their parent. A child
 * whose parent was not copied (it was archived, on a path that drops archived
 * rows) is dropped with it.
 *
 * Which path copies which table, and why the rest do not, is the table-level
 * guard in copy-paths-table-guard.test.ts.
 */

type LearningGoalRow = Pick<
  typeof learningGoals.$inferSelect,
  | "id"
  | "lineageId"
  | "lessonId"
  | "title"
  | "description"
  | "priority"
  | "order"
  | "archived"
>;
type ChapterLearningGoalRow = typeof chapterLearningGoals.$inferSelect;

export type ClipWithChildren = {
  readonly id: string;
  readonly webLinks: ReadonlyArray<typeof clipWebLinks.$inferSelect>;
  readonly transcriptWords: ReadonlyArray<
    typeof clipTranscriptWords.$inferSelect
  >;
  readonly overlays: ReadonlyArray<typeof overlays.$inferSelect>;
  readonly layers: ReadonlyArray<typeof clipLayers.$inferSelect>;
  readonly agentSessionEntries: ReadonlyArray<
    typeof agentSessionEntries.$inferSelect
  >;
};

/** The relational `with` that loads what `copyClipChildren` needs. */
export const clipChildrenWith = {
  webLinks: true,
  transcriptWords: true,
  overlays: true,
  layers: true,
  agentSessionEntries: true,
} as const;

// A Clip carries hundreds to thousands of Transcript Words; keep each insert
// well under Postgres's 65535 bind-parameter ceiling.
const CHUNK = 1000;

/** Anything that can insert: the database itself or an open transaction. */
type Inserter = Pick<Database, "insert">;

/** A Clip row loaded with `clipChildrenWith`. */
export type ClipToCopy = typeof clips.$inferSelect & ClipWithChildren;

export const insertInChunks = async <T extends PgTable>(
  tx: Inserter,
  table: T,
  rows: ReadonlyArray<PgInsertValue<T>>
) => {
  for (let i = 0; i < rows.length; i += CHUNK) {
    await tx.insert(table).values(rows.slice(i, i + CHUNK));
  }
};

/**
 * A Draft's live Learning Goals, owned by the copy. Ids come
 * from `goalIds` so the Chapter links can be re-pointed afterwards; each goal's
 * Lesson goes through `lessonIds` to its copy, or to none when that Lesson
 * was not copied. A goal's Section is its Lesson's, so nothing else places
 * it. Insert them after the Lessons, which they point at.
 *
 * `lineage: "kept"` (a Commit, and a Revert restoring the Draft) makes each
 * copy the same goal as its source; `"fresh"` (a duplicated Course) makes it a
 * new one, as a duplicated Course's Sections, Lessons and Videos are.
 */
export const copyLearningGoalValues = (
  goals: ReadonlyArray<LearningGoalRow>,
  copy: { readonly commitId: string; readonly lineage: "kept" | "fresh" },
  goalIds: ReadonlyMap<string, string>,
  lessonIds: ReadonlyMap<string, string>
): (typeof learningGoals.$inferInsert)[] =>
  goals.flatMap((goal) => {
    const id = goalIds.get(goal.id);
    if (!id || goal.archived) return [];
    return [
      {
        id,
        commitId: copy.commitId,
        ...(copy.lineage === "kept" ? { lineageId: goal.lineageId } : {}),
        lessonId: (goal.lessonId && lessonIds.get(goal.lessonId)) ?? null,
        title: goal.title,
        description: goal.description,
        priority: goal.priority,
        order: goal.order,
      },
    ];
  });

export const learningGoalsToCopy = (
  db: Pick<Database, "select">,
  versionId: string
) =>
  db
    .select({
      id: learningGoals.id,
      lineageId: learningGoals.lineageId,
      lessonId: learningGoals.lessonId,
      title: learningGoals.title,
      description: learningGoals.description,
      priority: learningGoals.priority,
      order: learningGoals.order,
      archived: learningGoals.archived,
    })
    .from(learningGoals)
    .where(
      and(
        or(
          eq(learningGoals.commitId, versionId),
          and(
            isNull(learningGoals.commitId),
            inArray(
              learningGoals.sectionId,
              db
                .select({ id: sections.id })
                .from(sections)
                .where(eq(sections.commitId, versionId))
            )
          )
        ),
        eq(learningGoals.archived, false)
      )
    )
    .orderBy(asc(learningGoals.order), asc(learningGoals.id));

export const fillMissingLearningGoalOwners = (
  db: Pick<Database, "execute">,
  versionId: string
) =>
  db.execute(sql`
    UPDATE ${learningGoals} SET ${sql.identifier(learningGoals.commitId.name)} = ${sections.commitId}
    FROM ${sections}
    WHERE ${learningGoals.sectionId} = ${sections.id}
      AND ${learningGoals.commitId} IS NULL
      AND ${sections.commitId} = ${versionId}
  `);

export const copyChapterLearningGoalValues = (
  links: ReadonlyArray<ChapterLearningGoalRow>,
  chapterIds: ReadonlyMap<string, string>,
  goalIdFor: (sourceGoalId: string) => string | undefined
): ChapterLearningGoalRow[] =>
  links.flatMap((link) => {
    const chapterId = chapterIds.get(link.chapterId);
    const learningGoalId = goalIdFor(link.learningGoalId);
    return chapterId && learningGoalId ? [{ chapterId, learningGoalId }] : [];
  });

export const copyLearningGoalDependencyValues = async (
  db: Pick<Database, "select">,
  goalIds: ReadonlyMap<string, string>
): Promise<(typeof learningGoalDependencies.$inferInsert)[]> => {
  if (goalIds.size === 0) return [];
  const rows = await db
    .select()
    .from(learningGoalDependencies)
    .where(inArray(learningGoalDependencies.dependentId, [...goalIds.keys()]));
  return rows.flatMap((row) => {
    const dependentId = goalIds.get(row.dependentId);
    const prerequisiteId = goalIds.get(row.prerequisiteId);
    return dependentId && prerequisiteId
      ? [{ dependentId, prerequisiteId }]
      : [];
  });
};

/** Every column but `id`, re-pointed at the copied Clip. */
const rebaseOntoClips = <R extends { id: string; clipId: string }>(
  rows: ReadonlyArray<R>,
  clipIds: ReadonlyMap<string, string>
): Omit<R, "id">[] =>
  rows.flatMap(({ id: _id, ...row }) => {
    const clipId = clipIds.get(row.clipId);
    return clipId ? [{ ...row, clipId }] : [];
  });

/**
 * A copied Clip's Clip Web Links, Transcript Words, Overlays, Layers and Agent
 * Session Entries. Each is timed against the Clip's own start or its Footage, and the
 * copy keeps the Clip's source range, so every row carries over verbatim. An
 * Agent Session Entry keeps pointing at the same Agent Session: sessions are
 * shared by every copy, never copied.
 */
export const copyClipChildren = async (
  tx: Inserter,
  sourceClips: ReadonlyArray<ClipWithChildren>,
  clipIds: ReadonlyMap<string, string>
) => {
  await insertInChunks(
    tx,
    clipWebLinks,
    rebaseOntoClips(
      sourceClips.flatMap((clip) => clip.webLinks),
      clipIds
    )
  );
  await insertInChunks(
    tx,
    clipTranscriptWords,
    rebaseOntoClips(
      sourceClips.flatMap((clip) => clip.transcriptWords),
      clipIds
    )
  );
  await insertInChunks(
    tx,
    overlays,
    rebaseOntoClips(
      sourceClips.flatMap((clip) => clip.overlays),
      clipIds
    )
  );
  await insertInChunks(
    tx,
    clipLayers,
    rebaseOntoClips(
      sourceClips.flatMap((clip) => clip.layers),
      clipIds
    )
  );
  await insertInChunks(
    tx,
    agentSessionEntries,
    rebaseOntoClips(
      sourceClips.flatMap((clip) => clip.agentSessionEntries),
      clipIds
    )
  );
};

/**
 * Copies Clips onto a Video, each at the place given, with every row that
 * hangs off them. For the Video-level copies — the Video copy and Create video
 * from selection — so neither of them hand-lists what a
 * Clip is made of. Every Clip column but its identity and its place comes from
 * spreading the source row, so a Clip column added later travels with no edit
 * here; a Clip child table added later fails copy-paths-table-guard.test.ts
 * until `copyClipChildren` carries it. That includes `archived` (an archived
 * Clip stays archived: which ones a path passes in is its own choice, see
 * `keepsArchived` in version-copy-manifest.ts) and `createdAt`, when the take
 * was filmed, which the footage stats date it by.
 *
 * Every copy here is a new Clip, so it gets a fresh `lineageId` (Lineage in
 * GLOSSARY.md): a split's second half, a copied Video's, a Short's. Only a
 * Commit and a Revert keep a Clip's lineage, and they copy through
 * `insertVideoChildren` instead.
 *
 * The one column the caller decides is `origin` (Clip Origin): `"copy"` for a
 * user-made copy, whose original stays where it was, so the copy is not new
 * filming; `"keep"` to carry the original's, for a move (Create video from
 * selection in "move" mode archives the originals, so the moved Clip is the
 * take and must still count).
 *
 * Returns the source -> copy Clip id map.
 */
export const copyClipsOntoVideo = async (
  tx: Inserter,
  placements: ReadonlyArray<{
    readonly clip: ClipToCopy;
    readonly videoId: string;
    readonly order: string;
  }>,
  options: { readonly origin: "copy" | "keep" }
): Promise<ReadonlyMap<string, string>> => {
  const clipIds = new Map(
    placements.map(({ clip }) => [clip.id, crypto.randomUUID()] as const)
  );
  await insertInChunks(
    tx,
    clips,
    placements.map(({ clip, videoId, order }) => {
      const {
        id,
        lineageId: _lineageId,
        webLinks: _webLinks,
        transcriptWords: _transcriptWords,
        overlays: _overlays,
        layers: _layers,
        agentSessionEntries: _agentSessionEntries,
        ...carried
      } = clip;
      return {
        ...carried,
        id: clipIds.get(id)!,
        videoId,
        order,
        origin: options.origin === "copy" ? ("copy" as const) : carried.origin,
      };
    })
  );
  await copyClipChildren(
    tx,
    placements.map(({ clip }) => clip),
    clipIds
  );
  return clipIds;
};

export type ClipChildField = keyof typeof clipChildrenWith;

export const replaceClipChildren = async (
  tx: Pick<Database, "insert" | "delete">,
  targetClipId: string,
  source: ClipWithChildren,
  fields: ReadonlySet<ClipChildField>
) => {
  const onto = new Map([[source.id, targetClipId]]);
  if (fields.has("webLinks")) {
    await tx.delete(clipWebLinks).where(eq(clipWebLinks.clipId, targetClipId));
    await insertInChunks(
      tx,
      clipWebLinks,
      rebaseOntoClips(source.webLinks, onto)
    );
  }
  if (fields.has("transcriptWords")) {
    await tx
      .delete(clipTranscriptWords)
      .where(eq(clipTranscriptWords.clipId, targetClipId));
    await insertInChunks(
      tx,
      clipTranscriptWords,
      rebaseOntoClips(source.transcriptWords, onto)
    );
  }
  if (fields.has("overlays")) {
    await tx.delete(overlays).where(eq(overlays.clipId, targetClipId));
    await insertInChunks(tx, overlays, rebaseOntoClips(source.overlays, onto));
  }
  if (fields.has("layers")) {
    await tx.delete(clipLayers).where(eq(clipLayers.clipId, targetClipId));
    await insertInChunks(tx, clipLayers, rebaseOntoClips(source.layers, onto));
  }
  if (fields.has("agentSessionEntries")) {
    await tx
      .delete(agentSessionEntries)
      .where(eq(agentSessionEntries.clipId, targetClipId));
    await insertInChunks(
      tx,
      agentSessionEntries,
      rebaseOntoClips(source.agentSessionEntries, onto)
    );
  }
};
