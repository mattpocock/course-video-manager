import type { DragEndEvent, DragOverEvent } from "@dnd-kit/core";

/**
 * A Section as the reorder module sees it: its id and its Lessons' ids, in
 * order. Each surface passes its own Sections, which already have this shape.
 */
export type ReorderSection = { id: string; lessons: readonly { id: string }[] };

export type LessonDrop = {
  targetSectionId: string;
  /** Insert before this lesson; `null` appends to the end of the target. */
  beforeLessonId: string | null;
};

/**
 * Resolve a lesson drag into a target section + drop anchor.
 *
 * - Dropping over a section container (e.g. an empty section) appends.
 * - Dropping over a lesson inserts before or after it, decided by whether the
 *   dragged card's centre is above or below the hovered lesson's centre.
 */
export function resolveLessonDrop(
  event: DragEndEvent | DragOverEvent,
  sections: readonly ReorderSection[]
): LessonDrop | null {
  const { active, over } = event;
  if (!over) return null;

  const overId = String(over.id);

  const overSection = sections.find((s) => s.id === overId);
  if (overSection) {
    return { targetSectionId: overSection.id, beforeLessonId: null };
  }

  const overSec = sections.find((s) => s.lessons.some((l) => l.id === overId));
  if (!overSec) return null;

  const overIndex = overSec.lessons.findIndex((l) => l.id === overId);
  const activeRect = active.rect.current.translated;
  const insertBefore = activeRect
    ? activeRect.top + activeRect.height / 2 <
      over.rect.top + over.rect.height / 2
    : true;

  const beforeLessonId = insertBefore
    ? overId
    : (overSec.lessons[overIndex + 1]?.id ?? null);

  return { targetSectionId: overSec.id, beforeLessonId };
}

/**
 * New lesson-id ordering for a within-section reorder, or `null` if the drop
 * leaves the order unchanged (or anchors the lesson on itself).
 */
export function computeReorderIds(
  lessons: readonly { id: string }[],
  lessonId: string,
  beforeLessonId: string | null
): string[] | null {
  if (beforeLessonId === lessonId) return null;

  const ids = lessons.map((l) => l.id);
  const without = ids.filter((id) => id !== lessonId);
  let insertAt = beforeLessonId
    ? without.indexOf(beforeLessonId)
    : without.length;
  if (insertAt === -1) insertAt = without.length;

  const next = [
    ...without.slice(0, insertAt),
    lessonId,
    ...without.slice(insertAt),
  ];
  if (next.length === ids.length && next.every((id, i) => id === ids[i])) {
    return null;
  }
  return next;
}

/**
 * New lesson-id ordering after bulk-moving a selection to an anchor, or `null`
 * if the selection is already contiguous at that position (no-op).
 *
 * Selected lessons are spliced out and re-inserted as one contiguous block at
 * `beforeLessonId`, preserving their relative order within the original array.
 */
export function computeBulkReorderIds(
  lessons: readonly { id: string }[],
  selectedIds: ReadonlySet<string>,
  beforeLessonId: string | null
): string[] | null {
  const ids = lessons.map((l) => l.id);
  const selected = ids.filter((id) => selectedIds.has(id));
  const without = ids.filter((id) => !selectedIds.has(id));

  let insertAt: number;
  if (!beforeLessonId) {
    insertAt = without.length;
  } else if (!selectedIds.has(beforeLessonId)) {
    insertAt = without.indexOf(beforeLessonId);
    if (insertAt === -1) insertAt = without.length;
  } else {
    const anchorIdx = ids.indexOf(beforeLessonId);
    const successor = ids
      .slice(anchorIdx + 1)
      .find((id) => !selectedIds.has(id));
    insertAt = successor ? without.indexOf(successor) : without.length;
  }

  const next = [
    ...without.slice(0, insertAt),
    ...selected,
    ...without.slice(insertAt),
  ];

  if (next.length === ids.length && next.every((id, i) => id === ids[i])) {
    return null;
  }
  return next;
}

/**
 * A surface-neutral Lesson move: what a drop does to Lesson order, for each
 * surface to map onto its own writes.
 *
 * - `reorder`: the Section's Lesson ids in their new order.
 * - `move-to-section`: the Lessons (in their source order) moved into another
 *   Section, before `beforeLessonId` (`null` appends).
 */
export type LessonMove =
  | { kind: "reorder"; sectionId: string; lessonIds: string[] }
  | {
      kind: "move-to-section";
      lessonIds: string[];
      targetSectionId: string;
      beforeLessonId: string | null;
    };

/**
 * The move a resolved drop makes, or `null` for a no-op drop. Within its
 * Section the dragged Lesson reorders; into another Section it moves at the
 * drop anchor.
 */
export function resolveLessonMove(opts: {
  sections: readonly ReorderSection[];
  lessonId: string;
  drop: LessonDrop;
  bulkLessonIds: ReadonlySet<string> | null;
}): LessonMove | null {
  const { sections, lessonId, drop, bulkLessonIds } = opts;
  const source = sections.find((s) => s.lessons.some((l) => l.id === lessonId));
  if (!source) return null;
  const bulk = bulkLessonIds && bulkLessonIds.size > 1 ? bulkLessonIds : null;

  if (source.id !== drop.targetSectionId) {
    return {
      kind: "move-to-section",
      lessonIds: bulk
        ? source.lessons.filter((l) => bulk.has(l.id)).map((l) => l.id)
        : [lessonId],
      targetSectionId: drop.targetSectionId,
      beforeLessonId: drop.beforeLessonId,
    };
  }

  const lessonIds = bulk
    ? computeBulkReorderIds(source.lessons, bulk, drop.beforeLessonId)
    : computeReorderIds(source.lessons, lessonId, drop.beforeLessonId);
  return lessonIds
    ? { kind: "reorder", sectionId: source.id, lessonIds }
    : null;
}

/**
 * The moves that undo `move`, given the Sections as they were before it, in
 * the order to make them. A reorder puts the Section's old order back. A move
 * to another Section moves each Lesson back, the last first, before the
 * Lesson that followed it there (`null`: it was the last).
 */
export function undoLessonMove(
  before: readonly ReorderSection[],
  move: LessonMove
): LessonMove[] {
  if (move.kind === "reorder") {
    const section = before.find((s) => s.id === move.sectionId);
    if (!section) return [];
    return [
      {
        kind: "reorder",
        sectionId: section.id,
        lessonIds: section.lessons.map((l) => l.id),
      },
    ];
  }
  return move.lessonIds.toReversed().flatMap((lessonId): LessonMove[] => {
    const source = before.find((s) => s.lessons.some((l) => l.id === lessonId));
    if (!source) return [];
    const at = source.lessons.findIndex((l) => l.id === lessonId);
    return [
      {
        kind: "move-to-section",
        lessonIds: [lessonId],
        targetSectionId: source.id,
        beforeLessonId: source.lessons[at + 1]?.id ?? null,
      },
    ];
  });
}
