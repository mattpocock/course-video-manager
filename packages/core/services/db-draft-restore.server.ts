import { Effect } from "effect";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  chapterLearningGoals,
  chapters,
  clipMockups,
  clips,
  learningGoalDependencies,
  learningGoals,
  lessons,
  sections,
  thumbnails,
  videos,
} from "../db/schema.js";
import type { Database } from "./drizzle-service.server.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import {
  insertGoalLinks,
  insertVideoChildren,
  loadVersionGoals,
  loadVersionTree,
  type GoalLinkValues,
  type VersionGoals,
  type VersionTree,
  type VersionTreeVideo,
} from "./db-version-copy.server.js";
import {
  copyLearningGoalDependencyValues,
  copyLearningGoalValues,
  insertInChunks,
} from "./copy-child-rows.js";
import { newIdsFor } from "./clip-mockup-comment-copy.js";
import {
  copiedLessonDependencies,
  lessonDependencyCopyFor,
} from "./lesson-dependency-copy.js";
import { repointPlanningDiagramGoalBoxes } from "./db-planning-diagram-goal-boxes.server.js";
import {
  goalKeysOf,
  goalsContentKey,
  linkedGoalIds,
  videoContentKey,
} from "./version-tree-content.js";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

const mapped = (ids: ReadonlyMap<string, string>, sourceId: string | null) =>
  Effect.fromNullable(sourceId === null ? undefined : ids.get(sourceId)).pipe(
    Effect.orDieWith(
      () => new Error(`restoreDraftTo: no Draft row stands for ${sourceId}`)
    )
  );

type SourceSection = VersionTree[number];
type SourceLesson = SourceSection["lessons"][number];

type SectionRow = typeof sections.$inferSelect;
type LessonRow = typeof lessons.$inferSelect;
type VideoRow = typeof videos.$inferSelect;

const loadDraftRows = (transaction: Database, draftId: string) =>
  makeDbCall(() =>
    transaction.query.sections.findMany({
      where: eq(sections.commitId, draftId),
      with: {
        lessons: { with: { videos: true } },
      },
    })
  );

const byLineage = <R extends { lineageId: string }>(
  rows: ReadonlyArray<R>,
  isLive: (row: R) => boolean
) => {
  const map = new Map<string, R>();
  for (const row of rows) {
    const held = map.get(row.lineageId);
    if (held === undefined || (!isLive(held) && isLive(row))) {
      map.set(row.lineageId, row);
    }
  }
  return map;
};

const sectionLive = (row: SectionRow) => row.archivedAt === null;
const notArchived = (row: { archived: boolean }) => !row.archived;

const sectionFields = (s: SourceSection) => ({
  title: s.title,
  order: s.order,
  description: s.description,
});

const lessonFields = (
  l: SourceLesson,
  sectionId: string,
  dependencies: string[] | null
) => ({
  sectionId,
  order: l.order,
  title: l.title,
  description: l.description,
  icon: l.icon,
  priority: l.priority,
  dependencies,
  authoringStatus: l.authoringStatus,
  optional: l.optional,
});

const videoFields = (v: VersionTreeVideo, lessonId: string) => ({
  lessonId,
  title: v.title,
  originalFootagePath: v.originalFootagePath,
  body: v.body,
  description: v.description,
  script: v.script,
  setupInstructions: v.setupInstructions,
  youtubeDraftTitle: v.youtubeDraftTitle,
  youtubeDraftDescription: v.youtubeDraftDescription,
  format: v.format,
  recorder: v.recorder,
});

const differs = (row: object, fields: object) =>
  Object.entries(fields).some(
    ([key, value]) =>
      JSON.stringify(Reflect.get(row, key)) !== JSON.stringify(value)
  );

type Plan = {
  readonly sectionIds: Map<string, string>;
  readonly lessonIds: Map<string, string>;
  readonly videoIds: Map<string, string>;
  readonly touchedVideoIds: Set<string>;
};

const archiveRows = (
  transaction: Database,
  ids: { sections: string[]; lessons: string[]; videos: string[] }
) =>
  Effect.gen(function* () {
    if (ids.sections.length > 0) {
      yield* makeDbCall(() =>
        transaction
          .update(sections)
          .set({ archivedAt: sql`now()`, rev: sql`${sections.rev} + 1` })
          .where(inArray(sections.id, ids.sections))
      );
    }
    if (ids.lessons.length > 0) {
      yield* makeDbCall(() =>
        transaction
          .update(lessons)
          .set({ archived: true, rev: sql`${lessons.rev} + 1` })
          .where(inArray(lessons.id, ids.lessons))
      );
    }
    if (ids.videos.length > 0) {
      yield* makeDbCall(() =>
        transaction
          .update(videos)
          .set({ archived: true, rev: sql`${videos.rev} + 1` })
          .where(inArray(videos.id, ids.videos))
      );
    }
  });

const restoreSections = (
  transaction: Database,
  draftId: string,
  source: VersionTree,
  draft: Map<string, SectionRow>,
  plan: Plan
) =>
  Effect.forEach(source, (s) =>
    Effect.gen(function* () {
      const row = draft.get(s.lineageId);
      if (row === undefined) {
        const [made] = yield* makeDbCall(() =>
          transaction
            .insert(sections)
            .values({
              commitId: draftId,
              lineageId: s.lineageId,
              ...sectionFields(s),
            })
            .returning({ id: sections.id })
        );
        if (made) plan.sectionIds.set(s.id, made.id);
        return;
      }
      plan.sectionIds.set(s.id, row.id);
      if (sectionLive(row) && !differs(row, sectionFields(s))) return;
      const { title, order, description } = sectionFields(s);
      yield* makeDbCall(() =>
        transaction
          .update(sections)
          .set({
            title,
            order,
            description,
            archivedAt: null,
            rev: sql`${sections.rev} + 1`,
          })
          .where(eq(sections.id, row.id))
      );
    })
  );

type DependenciesOf = (l: SourceLesson) => string[] | null;

const settleLessonIdsAndDependencies = (
  transaction: Database,
  source: VersionTree,
  draft: Map<string, LessonRow>,
  plan: Plan
) =>
  Effect.gen(function* () {
    const sourceLessons = source.flatMap((s) => s.lessons);
    for (const l of sourceLessons) {
      plan.lessonIds.set(
        l.id,
        draft.get(l.lineageId)?.id ?? crypto.randomUUID()
      );
    }
    const copy = yield* makeDbCall(() =>
      lessonDependencyCopyFor(transaction, sourceLessons, plan.lessonIds)
    );
    const dependenciesOf: DependenciesOf = (l) =>
      copiedLessonDependencies(l.dependencies, copy);
    return dependenciesOf;
  });

const restoreLessons = (
  transaction: Database,
  source: VersionTree,
  draft: Map<string, LessonRow>,
  plan: Plan,
  dependenciesOf: DependenciesOf
) =>
  Effect.gen(function* () {
    const sourceLessons = source.flatMap((s) => s.lessons);
    yield* Effect.forEach(sourceLessons, (l) =>
      Effect.gen(function* () {
        const fields = lessonFields(
          l,
          yield* mapped(plan.sectionIds, l.sectionId),
          dependenciesOf(l)
        );
        const row = draft.get(l.lineageId);
        if (row === undefined) {
          const id = yield* mapped(plan.lessonIds, l.id);
          yield* makeDbCall(() =>
            transaction.insert(lessons).values({
              id,
              lineageId: l.lineageId,
              ...fields,
            })
          );
          return;
        }
        if (!row.archived && !differs(row, fields)) return;
        const {
          sectionId,
          order,
          title,
          description,
          icon,
          priority,
          dependencies,
          authoringStatus,
          optional,
        } = fields;
        yield* makeDbCall(() =>
          transaction
            .update(lessons)
            .set({
              sectionId,
              order,
              title,
              description,
              icon,
              priority,
              dependencies,
              authoringStatus,
              optional,
              archived: false,
              rev: sql`${lessons.rev} + 1`,
            })
            .where(eq(lessons.id, row.id))
        );
      })
    );
  });

const restoreVideos = (
  transaction: Database,
  source: VersionTree,
  draft: Map<string, VideoRow>,
  plan: Plan
) =>
  Effect.forEach(
    source.flatMap((s) => s.lessons.flatMap((l) => l.videos)),
    (v) =>
      Effect.gen(function* () {
        const fields = videoFields(
          v,
          yield* mapped(plan.lessonIds, v.lessonId)
        );
        const row = draft.get(v.lineageId);
        if (row === undefined) {
          const [made] = yield* makeDbCall(() =>
            transaction
              .insert(videos)
              .values({ lineageId: v.lineageId, ...fields })
              .returning({ id: videos.id })
          );
          if (made) plan.videoIds.set(v.id, made.id);
          return;
        }
        plan.videoIds.set(v.id, row.id);
        if (!row.archived && !differs(row, fields)) return;
        plan.touchedVideoIds.add(row.id);
        const {
          lessonId,
          title,
          originalFootagePath,
          body,
          description,
          script,
          setupInstructions,
          youtubeDraftTitle,
          youtubeDraftDescription,
          format,
          recorder,
        } = fields;
        yield* makeDbCall(() =>
          transaction
            .update(videos)
            .set({
              lessonId,
              title,
              originalFootagePath,
              body,
              description,
              script,
              setupInstructions,
              youtubeDraftTitle,
              youtubeDraftDescription,
              format,
              recorder,
              archived: false,
              updatedAt: sql`now()`,
              rev: sql`${videos.rev} + 1`,
            })
            .where(eq(videos.id, row.id))
        );
      })
  );

const dependenciesAmong = (transaction: Database, goals: VersionGoals) =>
  goals.length === 0
    ? Effect.succeed([])
    : makeDbCall(() =>
        transaction
          .select({
            dependentId: learningGoalDependencies.dependentId,
            prerequisiteId: learningGoalDependencies.prerequisiteId,
          })
          .from(learningGoalDependencies)
          .where(
            inArray(
              learningGoalDependencies.dependentId,
              goals.map((goal) => goal.id)
            )
          )
      );

const restoreGoals = (
  transaction: Database,
  draftId: string,
  trees: { readonly source: VersionTree; readonly draft: VersionTree },
  goals: { readonly source: VersionGoals; readonly draft: VersionGoals },
  plan: Plan
) =>
  Effect.gen(function* () {
    const goalIds = new Map<string, string>();
    const replacedGoalIds = new Set<string>();
    const same =
      goalsContentKey(
        goals.draft,
        trees.draft,
        yield* dependenciesAmong(transaction, goals.draft)
      ) ===
      goalsContentKey(
        goals.source,
        trees.source,
        yield* dependenciesAmong(transaction, goals.source)
      );
    if (same) {
      goals.source.forEach((goal, i) => {
        const kept = goals.draft[i];
        if (kept) goalIds.set(goal.id, kept.id);
      });
      return { goalIds, replacedGoalIds };
    }
    goals.draft.forEach((goal) => replacedGoalIds.add(goal.id));
    goals.source.forEach((goal) => replacedGoalIds.add(goal.id));
    newIdsFor(goals.source).forEach((id, sourceId) =>
      goalIds.set(sourceId, id)
    );
    if (goals.draft.length > 0) {
      yield* makeDbCall(() =>
        transaction
          .update(learningGoals)
          .set({ archived: true })
          .where(
            inArray(
              learningGoals.id,
              goals.draft.map((goal) => goal.id)
            )
          )
      );
    }
    yield* makeDbCall(() =>
      insertInChunks(
        transaction,
        learningGoals,
        copyLearningGoalValues(
          goals.source,
          { commitId: draftId, lineage: "kept" },
          goalIds,
          plan.lessonIds
        )
      )
    );
    yield* makeDbCall(async () =>
      insertInChunks(
        transaction,
        learningGoalDependencies,
        await copyLearningGoalDependencyValues(transaction, goalIds)
      )
    );
    yield* repointPlanningDiagramGoalBoxes(transaction, {
      draftId,
      goalIdByLineage: new Map(
        goals.source.flatMap((goal) => {
          const id = goalIds.get(goal.id);
          return id === undefined ? [] : [[goal.lineageId, id] as const];
        })
      ),
    });
    return { goalIds, replacedGoalIds };
  });

const archiveVideoChildren = (transaction: Database, videoId: string) =>
  makeDbCall(async () => {
    await transaction
      .update(clips)
      .set({ archived: true })
      .where(and(eq(clips.videoId, videoId), eq(clips.archived, false)));
    await transaction
      .update(chapters)
      .set({ archived: true })
      .where(and(eq(chapters.videoId, videoId), eq(chapters.archived, false)));
    await transaction
      .update(clipMockups)
      .set({ archived: true })
      .where(
        and(eq(clipMockups.videoId, videoId), eq(clipMockups.archived, false))
      );
    await transaction
      .update(thumbnails)
      .set({ archivedAt: sql`now()` })
      .where(
        and(eq(thumbnails.videoId, videoId), isNull(thumbnails.archivedAt))
      );
  });

const takeKey = (clip: VersionTreeVideo["clips"][number]) =>
  JSON.stringify([
    clip.videoFilename,
    clip.sourceStartTime,
    clip.sourceEndTime,
    clip.createdAt.toISOString(),
  ]);

const clipsToTakeIn = (
  held: VersionTreeVideo | undefined,
  source: VersionTreeVideo
) => {
  const heldArchived = new Set(
    (held?.clips ?? []).filter((c) => c.archived).map(takeKey)
  );
  return source.clips.filter(
    (clip) => !clip.archived || !heldArchived.has(takeKey(clip))
  );
};

const repointGoalLinks = (
  transaction: Database,
  held: VersionTreeVideo,
  sourceVideo: VersionTreeVideo,
  goalIds: ReadonlyMap<string, string>
) =>
  Effect.gen(function* () {
    const heldChapterIds = held.chapters.map((chapter) => chapter.id);
    if (heldChapterIds.length > 0) {
      yield* makeDbCall(() =>
        transaction
          .delete(chapterLearningGoals)
          .where(inArray(chapterLearningGoals.chapterId, heldChapterIds))
      );
    }
    const chapterLinks = yield* Effect.forEach(
      sourceVideo.chapters.flatMap((chapter, i) =>
        chapter.chapterLearningGoals.map((link) => ({
          link,
          chapterId: heldChapterIds[i],
        }))
      ),
      ({ link, chapterId }) =>
        Effect.all({
          chapterId: Effect.fromNullable(chapterId).pipe(Effect.orDie),
          learningGoalId: mapped(goalIds, link.learningGoalId),
        })
    );
    return {
      chapters: chapterLinks,
    } satisfies GoalLinkValues;
  });

const videosOf = (tree: VersionTree) =>
  tree.flatMap((s) => s.lessons.flatMap((l) => l.videos));

const restoreVideoChildren = (
  transaction: Database,
  source: VersionTree,
  draftTree: VersionTree,
  goalRows: { readonly source: VersionGoals; readonly draft: VersionGoals },
  goals: { goalIds: Map<string, string>; replacedGoalIds: Set<string> },
  plan: Plan
) =>
  Effect.gen(function* () {
    const draftVideos = new Map(videosOf(draftTree).map((v) => [v.id, v]));
    const draftGoalKeys = goalKeysOf(goalRows.draft);
    const sourceGoalKeys = goalKeysOf(goalRows.source);
    const linksReplaced = (video: VersionTreeVideo) =>
      linkedGoalIds(video).some((id) => goals.replacedGoalIds.has(id));
    const links: GoalLinkValues[] = [];
    for (const sourceVideo of videosOf(source)) {
      const videoId = yield* mapped(plan.videoIds, sourceVideo.id);
      const held = draftVideos.get(videoId);
      const sameContent =
        held !== undefined &&
        videoContentKey(held, draftGoalKeys) ===
          videoContentKey(sourceVideo, sourceGoalKeys);
      if (sameContent && (linksReplaced(held) || linksReplaced(sourceVideo))) {
        links.push(
          yield* repointGoalLinks(transaction, held, sourceVideo, goals.goalIds)
        );
        continue;
      }
      if (sameContent) continue;
      yield* archiveVideoChildren(transaction, videoId);
      links.push(
        yield* insertVideoChildren(
          transaction,
          sourceVideo,
          videoId,
          goals.goalIds,
          clipsToTakeIn(held, sourceVideo)
        )
      );
      if (!plan.touchedVideoIds.has(videoId)) {
        yield* makeDbCall(() =>
          transaction
            .update(videos)
            .set({ updatedAt: sql`now()`, rev: sql`${videos.rev} + 1` })
            .where(eq(videos.id, videoId))
        );
      }
    }
    yield* insertGoalLinks(transaction, links);
  });

type DraftRows = Effect.Effect.Success<ReturnType<typeof loadDraftRows>>;

const sourceByLineage = (source: VersionTree) => ({
  sections: new Map(source.map((s) => [s.lineageId, s])),
  lessons: new Map(
    source.flatMap((s) => s.lessons).map((l) => [l.lineageId, l])
  ),
  videos: new Map(videosOf(source).map((v) => [v.lineageId, v])),
  sectionLineage: new Map(source.map((s) => [s.id, s.lineageId])),
  lessonLineage: new Map(
    source.flatMap((s) => s.lessons).map((l) => [l.id, l.lineageId])
  ),
});

const toArchive = (draftRows: DraftRows, source: VersionTree) => {
  const keep = sourceByLineage(source);
  const draftLessons = draftRows.flatMap((s) => s.lessons);
  return {
    sections: draftRows
      .filter((s) => sectionLive(s) && !keep.sections.has(s.lineageId))
      .map((s) => s.id),
    lessons: draftLessons
      .filter((l) => notArchived(l) && !keep.lessons.has(l.lineageId))
      .map((l) => l.id),
    videos: draftLessons
      .flatMap((l) => l.videos)
      .filter((v) => notArchived(v) && !keep.videos.has(v.lineageId))
      .map((v) => v.id),
  };
};

const movingAside = (
  draftRows: DraftRows,
  source: VersionTree,
  dependenciesOf: DependenciesOf
) => {
  const target = sourceByLineage(source);
  const draftSectionLineage = new Map(
    draftRows.map((s) => [s.id, s.lineageId])
  );
  const draftLessons = draftRows.flatMap((s) => s.lessons);
  const draftLessonLineage = new Map(
    draftLessons.map((l) => [l.id, l.lineageId])
  );
  const lessonMoves = (row: LessonRow) => {
    const l = target.lessons.get(row.lineageId);
    return (
      l !== undefined &&
      (differs(row, lessonFields(l, row.sectionId, dependenciesOf(l))) ||
        draftSectionLineage.get(row.sectionId) !==
          target.sectionLineage.get(l.sectionId))
    );
  };
  const videoMoves = (row: VideoRow) => {
    const v = target.videos.get(row.lineageId);
    return (
      v !== undefined &&
      (differs(row, videoFields(v, row.lessonId ?? "")) ||
        draftLessonLineage.get(row.lessonId ?? "") !==
          target.lessonLineage.get(v.lessonId ?? ""))
    );
  };
  return {
    sections: draftRows.filter((row) => {
      const s = target.sections.get(row.lineageId);
      return (
        sectionLive(row) && s !== undefined && differs(row, sectionFields(s))
      );
    }),
    lessons: draftLessons.filter((row) => notArchived(row) && lessonMoves(row)),
    videos: draftLessons
      .flatMap((l) => l.videos)
      .filter((row) => notArchived(row) && videoMoves(row)),
  };
};

const setAside = (
  transaction: Database,
  rows: ReturnType<typeof movingAside>
) =>
  makeDbCall(async () => {
    const ids = <R extends { id: string }>(list: R[]) => list.map((r) => r.id);
    if (rows.sections.length > 0) {
      await transaction
        .update(sections)
        .set({ archivedAt: sql`now()` })
        .where(inArray(sections.id, ids(rows.sections)));
    }
    if (rows.lessons.length > 0) {
      await transaction
        .update(lessons)
        .set({ archived: true })
        .where(inArray(lessons.id, ids(rows.lessons)));
    }
    if (rows.videos.length > 0) {
      await transaction
        .update(videos)
        .set({ archived: true })
        .where(inArray(videos.id, ids(rows.videos)));
    }
  });

export const restoreDraftTo = (
  transaction: Database,
  input: { readonly draftId: string; readonly sourceId: string }
) =>
  Effect.gen(function* () {
    const source = yield* loadVersionTree(transaction, input.sourceId);
    const draftTree = yield* loadVersionTree(transaction, input.draftId);
    const goalRows = {
      source: yield* loadVersionGoals(transaction, input.sourceId),
      draft: yield* loadVersionGoals(transaction, input.draftId),
    };
    const draftRows = yield* loadDraftRows(transaction, input.draftId);
    const draftLessons = draftRows.flatMap((s) => s.lessons);
    const plan: Plan = {
      sectionIds: new Map(),
      lessonIds: new Map(),
      videoIds: new Map(),
      touchedVideoIds: new Set(),
    };
    const draftLessonsByLineage = byLineage(draftLessons, notArchived);
    const dependenciesOf = yield* settleLessonIdsAndDependencies(
      transaction,
      source,
      draftLessonsByLineage,
      plan
    );
    yield* archiveRows(transaction, toArchive(draftRows, source));
    yield* setAside(
      transaction,
      movingAside(draftRows, source, dependenciesOf)
    );
    yield* restoreSections(
      transaction,
      input.draftId,
      source,
      byLineage(draftRows, sectionLive),
      plan
    );
    yield* restoreLessons(
      transaction,
      source,
      draftLessonsByLineage,
      plan,
      dependenciesOf
    );
    yield* restoreVideos(
      transaction,
      source,
      byLineage(
        draftLessons.flatMap((l) => l.videos),
        notArchived
      ),
      plan
    );
    const goals = yield* restoreGoals(
      transaction,
      input.draftId,
      { source, draft: draftTree },
      goalRows,
      plan
    );
    yield* restoreVideoChildren(
      transaction,
      source,
      draftTree,
      goalRows,
      goals,
      plan
    );
  });
