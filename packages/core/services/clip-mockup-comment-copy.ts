import type { clipMockupComments } from "../db/schema.js";

type CommentRow = typeof clipMockupComments.$inferSelect;

/**
 * A fresh id for each row about to be copied, keyed by its source id. The copy
 * paths make ids themselves rather than leave it to the table, so the comments
 * can be re-pointed at the copied parents.
 */
export const newIdsFor = (
  rows: ReadonlyArray<{ readonly id: string }>
): Map<string, string> =>
  new Map(rows.map((row) => [row.id, crypto.randomUUID()]));

/**
 * The insert values that carry a Video's Clip Mockup Comments into a copy of
 * that Video. Each comment is re-pointed at the COPY of its parent, looked up
 * in the old-id -> new-id maps the caller filled while copying the Clip
 * Mockups, the Clip Mockup Chapters and the Chapters. A comment whose parent was not copied (it was
 * archived) is dropped, the same way its parent was.
 */
export const copyClipMockupCommentValues = (
  comments: ReadonlyArray<CommentRow>,
  newVideoId: string,
  parentIds: {
    readonly clipMockups: ReadonlyMap<string, string>;
    readonly clipMockupChapters: ReadonlyMap<string, string>;
    readonly chapters: ReadonlyMap<string, string>;
  }
): (typeof clipMockupComments.$inferInsert)[] =>
  comments.flatMap((comment) => {
    const copied = (id: string | null, ids: ReadonlyMap<string, string>) =>
      id === null ? null : (ids.get(id) ?? null);
    const clipMockupId = copied(comment.clipMockupId, parentIds.clipMockups);
    const clipMockupChapterId = copied(
      comment.clipMockupChapterId,
      parentIds.clipMockupChapters
    );
    const chapterId = copied(comment.chapterId, parentIds.chapters);
    if (!clipMockupId && !clipMockupChapterId && !chapterId) return [];
    return [
      {
        videoId: newVideoId,
        clipMockupId,
        clipMockupChapterId,
        chapterId,
        body: comment.body,
        createdAt: comment.createdAt,
        updatedAt: comment.updatedAt,
      },
    ];
  });
