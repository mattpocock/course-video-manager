import type { deepLinkFocusReducer } from "@/features/entity-links/deep-link-focus-reducer";
import type { TimelineItem } from "./clip-state-reducer";

type Candidate = deepLinkFocusReducer.Candidate;

/**
 * The timeline's Clips, Chapters, Clip Mockups and Clip Mockup Comments as a
 * link can name them: by database id, under the frontend id the editor selects
 * by. An item still only on the frontend has no database id yet, so no link can
 * name it. One on its way to the archive is still listed, so the link says so
 * rather than "missing". A Comment is focused through the Clip Mockup or
 * Chapter it was left on, where its thread opens.
 */
export const editorDeepLinkCandidates = (
  items: ReadonlyArray<TimelineItem>,
  commentsByParent: ReadonlyMap<string, ReadonlyArray<{ id: string }>>
): Candidate[] =>
  items.flatMap((item): Candidate[] => {
    const commentsOn = (parentId: string): Candidate[] =>
      (commentsByParent.get(parentId) ?? []).map((comment) => ({
        type: "clip-mockup-comment",
        id: comment.id,
        key: item.frontendId,
        anchor: parentId,
      }));
    if (item.type === "on-database") {
      return [
        {
          type: "clip",
          id: item.databaseId,
          key: item.frontendId,
          anchor: item.databaseId,
          archived: !!item.shouldArchive,
        },
      ];
    }
    if (item.type === "chapter-on-database") {
      return [
        {
          type: "chapter",
          id: item.databaseId,
          key: item.frontendId,
          anchor: item.databaseId,
        },
        ...commentsOn(item.databaseId),
      ];
    }
    if (item.type === "clip-mockup") {
      return [
        {
          type: "clip-mockup",
          id: item.clipMockupId,
          key: item.frontendId,
          anchor: item.clipMockupId,
          archived: !!item.shouldArchive,
        },
        ...commentsOn(item.clipMockupId),
      ];
    }
    return [];
  });
