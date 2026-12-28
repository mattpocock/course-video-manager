import { and, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import {
  chapterLearningGoals,
  clipMockupComments,
  learningGoalDependencies,
  lessons,
} from "../db/schema.js";
import { replaceClipChildren } from "./copy-child-rows.js";
import { insertVideoChildren } from "./db-version-copy.server.js";
import { requireDraft } from "./draft-guard.server.js";
import type { Database } from "./drizzle-service.server.js";
import { recordEdit, type RecordEditInput } from "./edit-log.server.js";
import {
  diffTrees,
  entityKey,
  liveByKey,
  liveRelations,
  parentKeyOf,
  type TreeEntity,
  type TreeEntityKind,
  type TreeRelation,
  type TreeSnapshot,
} from "./tree-diff.js";
import { loadTreeSnapshot } from "./tree-snapshot.server.js";
import {
  tryDb,
  isOwnedField,
  isClipChildField,
  EDIT_KIND,
  updateRow,
  archivedValues,
  loadSource,
  byKey,
  KIND_ORDER,
  CHILD_KINDS,
  type Plan,
  createIds,
  parentIdOf,
  fieldValues,
  insertTopLevel,
  positionValues,
} from "./merge-writer-rows.server.js";

const ORDER_UNIQUE: ReadonlySet<TreeEntityKind> = new Set([
  "section",
  "lesson",
]);

const archiveAndSetAside = (
  tx: Database,
  live: ReadonlyMap<string, TreeEntity>,
  merged: ReadonlyMap<string, TreeEntity>
) =>
  Effect.gen(function* () {
    for (const [key, entity] of live) {
      const next = merged.get(key);
      const parentKey = parentKeyOf(entity);
      const topmost =
        parentKey === null || merged.has(parentKey) || !live.has(parentKey);
      const moving =
        next !== undefined &&
        ORDER_UNIQUE.has(entity.kind) &&
        (next.parent !== entity.parent || next.order !== entity.order);
      if ((next === undefined && topmost) || moving) {
        yield* updateRow(
          tx,
          entity.kind,
          entity.id,
          archivedValues(entity.kind, true)
        );
      }
    }
  });

const upsertEntities = (tx: Database, plan: Plan, ids: Map<string, string>) =>
  Effect.gen(function* () {
    const current = byKey(plan.ours);
    const live = liveByKey(plan.ours);
    const merged = liveByKey(plan.merged);
    const newChildren = new Map<string, TreeEntity[]>();
    for (const kind of KIND_ORDER) {
      for (const [key, entity] of merged) {
        if (entity.kind !== kind) continue;
        const now = current.get(key);
        const parentId = parentIdOf(ids, entity);
        if (now === undefined) {
          if (CHILD_KINDS.has(kind)) {
            const video = parentId ?? "";
            newChildren.set(video, [...(newChildren.get(video) ?? []), entity]);
            continue;
          }
          ids.set(key, yield* insertTopLevel(tx, plan, entity, parentId));
          continue;
        }
        const wasLive = live.get(key);
        const values = {
          ...(yield* fieldValues(plan, entity, wasLive)),
          ...positionValues(entity, wasLive, parentId),
          ...(wasLive === undefined ||
          (ORDER_UNIQUE.has(kind) &&
            (wasLive.parent !== entity.parent ||
              wasLive.order !== entity.order))
            ? archivedValues(kind, false)
            : {}),
        };
        if (Object.keys(values).length > 0) {
          yield* updateRow(tx, kind, now.id, values);
        }
      }
    }
    return newChildren;
  });

const insertChildren = (
  tx: Database,
  plan: Plan,
  newChildren: ReadonlyMap<string, ReadonlyArray<TreeEntity>>
) =>
  Effect.forEach(newChildren, ([videoId, children]) =>
    Effect.gen(function* () {
      if (videoId === "") {
        return yield* Effect.die(
          new Error("The Merge writer found a row with no Video to go in")
        );
      }
      const theirs = byKey(plan.theirs);
      const sourceIds = new Set(
        children.flatMap((c) => {
          const side = theirs.get(entityKey(c.kind, c.lineageId));
          return side === undefined ? [] : [side.id];
        })
      );
      const parentSourceId = children
        .map((c) => theirs.get(entityKey(c.kind, c.lineageId))?.parent)
        .find((parent) => parent !== undefined && parent !== null);
      const sourceVideo = [...plan.source.videos.values()].find(
        (v) => v.lineageId === parentSourceId
      );
      if (sourceVideo === undefined) {
        return yield* Effect.die(
          new Error(`The Merge writer has no source Video for ${videoId}`)
        );
      }
      const picked = <R extends { id: string }>(rows: ReadonlyArray<R>) =>
        rows.filter((row) => sourceIds.has(row.id));
      const clipsIn = picked(sourceVideo.clips);
      yield* insertVideoChildren(
        tx,
        {
          ...sourceVideo,
          clips: clipsIn,
          chapters: picked(sourceVideo.chapters),
          clipMockups: picked(sourceVideo.clipMockups),
          clipMockupComments: [],
          thumbnails: picked(sourceVideo.thumbnails),
        },
        videoId,
        new Map(),
        clipsIn
      );
    })
  );

const replaceOwnedFields = (tx: Database, plan: Plan, written: TreeSnapshot) =>
  Effect.gen(function* () {
    const now = liveByKey(written);
    const theirs = byKey(plan.theirs);
    for (const [key, entity] of liveByKey(plan.merged)) {
      const held = now.get(key);
      const side = theirs.get(key);
      if (held === undefined || side === undefined) continue;
      const differing = Object.keys(entity.fields).filter(
        (field) =>
          isOwnedField(entity.kind, field) &&
          entity.fields[field] !== held.fields[field] &&
          entity.fields[field] === side.fields[field]
      );
      if (differing.length === 0) continue;
      if (entity.kind === "clip") {
        const clip = plan.source.clips.get(side.id);
        if (clip === undefined) continue;
        yield* tryDb(() =>
          replaceClipChildren(
            tx,
            held.id,
            clip,
            new Set(differing.filter(isClipChildField))
          )
        );
      }
      if (entity.kind === "video" && differing.includes("clipMockupComments")) {
        yield* replaceComments(tx, plan, written, held.id, side.id);
      }
    }
  });

const replaceComments = (
  tx: Database,
  plan: Plan,
  written: TreeSnapshot,
  videoId: string,
  sourceVideoId: string
) =>
  Effect.gen(function* () {
    const lineageOf = new Map(plan.theirs.entities.map((e) => [e.id, e]));
    const draftIds = createIds(written);
    const draftIdOf = (sourceId: string | null) => {
      if (sourceId === null) return null;
      const e = lineageOf.get(sourceId);
      return e === undefined
        ? null
        : (draftIds.get(entityKey(e.kind, e.lineageId)) ?? null);
    };
    const comments = plan.source.comments.get(sourceVideoId) ?? [];
    yield* tryDb(() =>
      tx
        .delete(clipMockupComments)
        .where(eq(clipMockupComments.videoId, videoId))
    );
    const values = comments.flatMap(({ id: _id, ...comment }) => {
      const clipMockupId = draftIdOf(comment.clipMockupId);
      const chapterId = draftIdOf(comment.chapterId);
      return clipMockupId === null && chapterId === null
        ? []
        : [{ ...comment, videoId, clipMockupId, chapterId }];
    });
    if (values.length > 0) {
      yield* tryDb(() => tx.insert(clipMockupComments).values(values));
    }
  });

const relationsOf = (tree: TreeSnapshot) =>
  liveRelations(tree.relations, liveByKey(tree));

const writeRelations = (tx: Database, plan: Plan, written: TreeSnapshot) =>
  Effect.gen(function* () {
    const ids = createIds(written);
    const idOf = (kind: TreeEntityKind, lineage: string) =>
      ids.get(entityKey(kind, lineage));
    const want = relationsOf(plan.merged);
    const have = relationsOf(written);
    const added = [...want].filter(([key]) => !have.has(key)).map(([, r]) => r);
    const removed = [...have]
      .filter(([key]) => !want.has(key))
      .map(([, r]) => r);
    const lessonsTouched = new Set<string>();
    for (const r of [...removed, ...added]) {
      const isAdd = added.includes(r);
      if (r.kind === "learningGoalDependency") {
        const dependentId = idOf("learningGoal", r.from);
        const prerequisiteId = idOf("learningGoal", r.to);
        if (dependentId === undefined || prerequisiteId === undefined) continue;
        yield* tryDb(() =>
          isAdd
            ? tx
                .insert(learningGoalDependencies)
                .values({ dependentId, prerequisiteId })
            : tx
                .delete(learningGoalDependencies)
                .where(
                  and(
                    eq(learningGoalDependencies.dependentId, dependentId),
                    eq(learningGoalDependencies.prerequisiteId, prerequisiteId)
                  )
                )
        );
      } else if (r.kind === "chapterLearningGoal") {
        const chapterId = idOf("chapter", r.from);
        const learningGoalId = idOf("learningGoal", r.to);
        if (chapterId === undefined || learningGoalId === undefined) continue;
        yield* tryDb(() =>
          isAdd
            ? tx
                .insert(chapterLearningGoals)
                .values({ chapterId, learningGoalId })
            : tx
                .delete(chapterLearningGoals)
                .where(
                  and(
                    eq(chapterLearningGoals.chapterId, chapterId),
                    eq(chapterLearningGoals.learningGoalId, learningGoalId)
                  )
                )
        );
      } else {
        lessonsTouched.add(r.from);
      }
    }
    for (const lesson of lessonsTouched) {
      const id = idOf("lesson", lesson);
      if (id === undefined) continue;
      const dependencies = [...want.values()]
        .filter((r) => r.kind === "lessonDependency" && r.from === lesson)
        .flatMap((r) => {
          const to = idOf("lesson", r.to);
          return to === undefined ? [] : [to];
        });
      yield* tryDb(() =>
        tx
          .update(lessons)
          .set({ dependencies, rev: sql`${lessons.rev} + 1` })
          .where(eq(lessons.id, id))
      );
    }
  });

const relationOwner = (r: TreeRelation): readonly [TreeEntityKind, string] =>
  r.kind === "learningGoalDependency"
    ? ["learningGoal", r.from]
    : r.kind === "lessonDependency"
      ? ["lesson", r.from]
      : ["chapter", r.from];

const recordMergeEdits = (
  tx: Database,
  ours: TreeSnapshot,
  written: TreeSnapshot
) =>
  Effect.gen(function* () {
    const ids = createIds(written);
    const edits = new Map<string, RecordEditInput>();
    for (const change of diffTrees(ours, written)) {
      if ("relation" in change) {
        const [kind, lineage] = relationOwner({
          kind: change.relation,
          from: change.from,
          to: change.to,
        });
        const id = ids.get(entityKey(kind, lineage));
        if (id !== undefined) {
          edits.set(`${kind}:${id}:update`, {
            kind: EDIT_KIND[kind],
            id,
            action: "update",
          });
        }
        continue;
      }
      const action =
        change.change === "added"
          ? "create"
          : change.change === "archived"
            ? "archive"
            : change.change === "moved"
              ? "move"
              : "update";
      edits.set(`${change.entity}:${change.id}:${action}`, {
        kind: EDIT_KIND[change.entity],
        id: change.id,
        action,
      });
    }
    yield* Effect.forEach(edits.values(), (edit) => recordEdit(tx, edit), {
      discard: true,
    });
    return edits.size;
  });

export interface ApplyMergedTreeInput {
  readonly draftId: string;
  readonly ours: TreeSnapshot;
  readonly theirs: TreeSnapshot;
  readonly theirsVersionId: string;
  readonly merged: TreeSnapshot;
}

export const applyMergedTree = Effect.fn("applyMergedTree")(function* (
  tx: Database,
  input: ApplyMergedTreeInput
) {
  yield* requireDraft(tx, input.draftId);
  return yield* applyMergeCommitTree(tx, input);
});

export const applyMergeCommitTree = Effect.fn("applyMergeCommitTree")(
  function* (tx: Database, input: ApplyMergedTreeInput) {
    const source = yield* loadSource(tx, input.theirsVersionId);
    const plan: Plan = { ...input, source };
    const ids = createIds(input.ours);
    yield* archiveAndSetAside(
      tx,
      liveByKey(input.ours),
      liveByKey(input.merged)
    );
    const newChildren = yield* upsertEntities(tx, plan, ids);
    yield* insertChildren(tx, plan, newChildren);
    const placed = yield* loadTreeSnapshot(tx, input.draftId);
    yield* replaceOwnedFields(tx, plan, placed);
    yield* writeRelations(tx, plan, placed);
    const written = yield* loadTreeSnapshot(tx, input.draftId);
    const left = diffTrees(input.merged, written);
    if (left.length > 0) {
      return yield* Effect.die(
        new Error(
          `The Merge writer left the Draft unlike the merged tree: ${JSON.stringify(left.slice(0, 5))}`
        )
      );
    }
    return { edits: yield* recordMergeEdits(tx, input.ours, written) };
  }
);
