import type {
  DatabaseId,
  FrontendId,
  FrontendInsertionPoint,
  TimelineItem,
} from "./clip-state-reducer.types";
import { insertionPointAfter, isActive } from "./insert-at-point";
import { anchorIdOf } from "@/services/clip-service";

const insertionPointAbove = (
  allItems: readonly TimelineItem[],
  remaining: readonly (TimelineItem | undefined)[],
  id: FrontendId
): FrontendInsertionPoint => {
  const index = allItems.findIndex((item) => item.frontendId === id);
  const above = remaining.slice(0, index).findLast(isActive);
  if (above) return insertionPointAfter(above);
  return { type: allItems[index]?.type === "clip-mockup" ? "start" : "end" };
};

export const archiveClips = (
  allItems: TimelineItem[],
  frontendIds: FrontendId[],
  insertionPoint: FrontendInsertionPoint
): {
  items: TimelineItem[];
  insertionPoint: FrontendInsertionPoint;
  clipsToArchive: Set<DatabaseId>;
  chaptersToArchive: Set<DatabaseId>;
  clipMockupsToArchive: Set<string>;
} => {
  const clipsToArchive = new Set<DatabaseId>();
  const chaptersToArchive = new Set<DatabaseId>();
  const clipMockupsToArchive = new Set<string>();

  const items: (TimelineItem | undefined)[] = [...allItems];
  for (const clipId of frontendIds) {
    const index = items.findIndex((c) => c?.frontendId === clipId);
    if (index === -1) continue;

    const itemToReplace = items[index]!;
    if (itemToReplace.type === "optimistically-added") {
      if (itemToReplace.isOrphaned) {
        items[index] = undefined;
      } else {
        items[index] = { ...itemToReplace, shouldArchive: true };
      }
    } else if (itemToReplace.type === "effect-clip-optimistically-added") {
      // Effect clips that haven't been persisted yet can just be removed
      items[index] = undefined;
    } else if (itemToReplace.type === "on-database") {
      clipsToArchive.add(itemToReplace.databaseId);
      items[index] = { ...itemToReplace, shouldArchive: true };
    } else if (itemToReplace.type === "chapter-optimistically-added") {
      items[index] = { ...itemToReplace, shouldArchive: true };
    } else if (itemToReplace.type === "chapter-on-database") {
      chaptersToArchive.add(itemToReplace.databaseId);
      items[index] = undefined;
    } else if (!itemToReplace.shouldArchive) {
      clipMockupsToArchive.add(itemToReplace.clipMockupId);
      items[index] = { ...itemToReplace, shouldArchive: true };
    }
  }

  const isArchivedChapter = (id: FrontendId) => {
    const item = allItems.find((each) => each.frontendId === id);
    return (
      item?.type === "chapter-on-database" ||
      item?.type === "chapter-optimistically-added"
    );
  };
  const anchorId =
    insertionPoint.type === "start" || insertionPoint.type === "end"
      ? null
      : anchorIdOf(insertionPoint);
  const pointFollows =
    frontendIds.find((id) => id === anchorId) ??
    frontendIds.find(isArchivedChapter);

  return {
    items: items.filter((c) => c !== undefined),
    insertionPoint:
      pointFollows === undefined
        ? insertionPoint
        : insertionPointAbove(allItems, items, pointFollows),
    clipsToArchive,
    chaptersToArchive,
    clipMockupsToArchive,
  };
};
