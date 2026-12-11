import { endOfChapter, type TimelineKey } from "./timeline.js";

export type ClipMockupPlacement =
  | { readonly type: "before"; readonly itemId: string }
  | { readonly type: "after"; readonly itemId: string }
  | { readonly type: "end-of-chapter"; readonly chapterId: string }
  | { readonly type: "end" };

export const placementIndexIn = (
  items: readonly TimelineKey[],
  placement: ClipMockupPlacement
): number => {
  switch (placement.type) {
    case "end":
      return items.length;
    case "end-of-chapter":
      return items.some(
        (item) => item.type === "chapter" && item.id === placement.chapterId
      )
        ? endOfChapter(items, placement.chapterId)
        : -1;
    case "before":
    case "after": {
      const at = items.findIndex((item) => item.id === placement.itemId);
      if (at === -1) return -1;
      return placement.type === "before" ? at : at + 1;
    }
  }
};
