import type {
  FrontendInsertionPoint,
  TimelineItem,
} from "./clip-state-reducer.types";

const isChapterItem = (item: TimelineItem) =>
  item.type === "chapter-on-database" ||
  item.type === "chapter-optimistically-added";

const afterItem = (item: TimelineItem): FrontendInsertionPoint => {
  if (isChapterItem(item)) {
    return { type: "after-chapter", frontendChapterId: item.frontendId };
  }
  return { type: "after-clip", frontendClipId: item.frontendId };
};

export const insertionPointAfterIndex = (
  items: readonly TimelineItem[],
  index: number
): FrontendInsertionPoint => {
  const above = items
    .slice(0, index + 1)
    .findLast((item) => item.type !== "clip-mockup");
  return above ? afterItem(above) : { type: "start" };
};

const pastClipMockups = (items: readonly TimelineItem[], from: number) => {
  let at = from;
  while (items[at]?.type === "clip-mockup") at++;
  return at;
};

const indexAtPoint = (
  items: readonly TimelineItem[],
  newItem: TimelineItem,
  insertionPoint: FrontendInsertionPoint
): number => {
  if (insertionPoint.type === "start") return 0;
  if (insertionPoint.type === "end") {
    return isChapterItem(newItem)
      ? items.length
      : items.findLastIndex((item) => item.type !== "clip-mockup") + 1;
  }

  const targetId =
    insertionPoint.type === "after-clip"
      ? insertionPoint.frontendClipId
      : insertionPoint.frontendChapterId;

  const targetIndex = items.findIndex((item) => item.frontendId === targetId);

  if (targetIndex === -1) {
    throw new Error(`Target item not found when inserting after: ${targetId}`);
  }

  return isChapterItem(newItem)
    ? pastClipMockups(items, targetIndex + 1)
    : targetIndex + 1;
};

export const insertAtPoint = (
  items: TimelineItem[],
  newItem: TimelineItem,
  insertionPoint: FrontendInsertionPoint
): { items: TimelineItem[]; insertionPoint: FrontendInsertionPoint } => {
  const at = indexAtPoint(items, newItem, insertionPoint);
  return {
    items: [...items.slice(0, at), newItem, ...items.slice(at)],
    insertionPoint:
      insertionPoint.type === "end" ? { type: "end" } : afterItem(newItem),
  };
};

export const chapterIndexAfter = (
  items: readonly TimelineItem[],
  index: number
): number => pastClipMockups(items, index + 1);

/**
 * Returns the default insertion point: below the first section that has no
 * clips after it (before the next section or end of list). Falls back to "end".
 */
export function defaultInsertionPoint(
  items: TimelineItem[]
): FrontendInsertionPoint {
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (isChapterItem(item)) {
      const nextChapter = items.findIndex(
        (next, j) => j > i && isChapterItem(next)
      );
      const under = items.slice(
        i + 1,
        nextChapter === -1 ? items.length : nextChapter
      );
      if (under.every((next) => next.type === "clip-mockup")) {
        return {
          type: "after-chapter",
          frontendChapterId: item.frontendId,
        };
      }
    }
  }
  return { type: "end" };
}
