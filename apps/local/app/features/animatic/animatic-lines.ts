/**
 * A Video's Animatic READ AS LINES rather than watched: each Chapter, then the
 * spoken line of every Clip Mockup inside it, one clip at a time (ADR 0065, mattpocock/personal-wiki#1046).
 * Shared by the Video Editor's Animatic tab and Suggestions,
 * so they read the same list in the same order. EMPTY when there is
 * no Clip Mockup: a Chapter alone says nothing, so an empty list is how each
 * surface knows to hide. Every row carries the bodies of its Clip Mockup
 * Comments, oldest first.
 */
export type AnimaticLine =
  | {
      readonly type: "chapter";
      readonly id: string;
      readonly name: string;
      readonly comments: readonly string[];
    }
  | {
      readonly type: "clip-mockup";
      readonly id: string;
      readonly line: string;
      readonly comments: readonly string[];
      /**
       * 1-based, counting Clip Mockups only — the same number the Animatic
       * page shows, so "number 14" means one clip everywhere.
       */
      readonly position: number;
    };

/** What a comment needs to be filed under its parent. */
export interface CommentParentIds {
  readonly clipMockupId: string | null;
  readonly chapterId: string | null;
}

/**
 * Comments keyed by the id of the one Clip Mockup or Chapter they hang off,
 * each list in the order given. The one place that reads the pair of parent
 * ids, for the Animatic's lines and its threads alike.
 */
export function groupCommentsByParent<C extends CommentParentIds>(
  comments: readonly C[]
): ReadonlyMap<string, readonly C[]> {
  const byParent = new Map<string, C[]>();
  for (const comment of comments) {
    const parentId = comment.clipMockupId ?? comment.chapterId;
    if (!parentId) continue;
    const list = byParent.get(parentId) ?? [];
    list.push(comment);
    byParent.set(parentId, list);
  }
  return byParent;
}

/**
 * `clipMockups` and `chapters` arrive in Animatic order, as the shared read
 * returns them. A Clip Mockup with no Chapter (an older app wrote it) comes
 * first.
 */
export function buildAnimaticLines(params: {
  readonly clipMockups: readonly {
    readonly id: string;
    readonly line: string;
    readonly chapterId: string | null;
  }[];
  readonly chapters: readonly {
    readonly id: string;
    readonly name: string;
  }[];
  readonly comments: readonly (CommentParentIds & { readonly body: string })[];
}): AnimaticLine[] {
  if (params.clipMockups.length === 0) return [];

  const commentsByParent = groupCommentsByParent(params.comments);
  const commentsOf = (id: string) =>
    (commentsByParent.get(id) ?? []).map((c) => c.body);

  let position = 0;
  const mockupLine = (
    m: (typeof params.clipMockups)[number]
  ): AnimaticLine => ({
    type: "clip-mockup",
    id: m.id,
    line: m.line,
    comments: commentsOf(m.id),
    position: ++position,
  });
  const lines = params.clipMockups
    .filter((m) => m.chapterId === null)
    .map(mockupLine);
  for (const chapter of params.chapters) {
    lines.push({
      type: "chapter",
      id: chapter.id,
      name: chapter.name,
      comments: commentsOf(chapter.id),
    });
    for (const m of params.clipMockups) {
      if (m.chapterId === chapter.id) lines.push(mockupLine(m));
    }
  }
  return lines;
}
