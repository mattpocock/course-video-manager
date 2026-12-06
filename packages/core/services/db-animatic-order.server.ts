import type { Database } from "./drizzle-service.server.js";
import { chapters, clipMockups, videos } from "../db/schema.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import { and, asc, eq, sql } from "drizzle-orm";
import { Effect } from "effect";

export type AnimaticOrderItem =
  | { readonly type: "chapter"; readonly id: string; readonly order: string }
  | {
      readonly type: "clipMockup";
      readonly id: string;
      readonly order: string;
      readonly chapterId: string | null;
    };

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });

export const animaticOrderBy = [
  sql`${chapters.order} ASC NULLS FIRST`,
  sql`${chapters.id} ASC NULLS FIRST`,
  asc(clipMockups.order),
  asc(clipMockups.id),
] as const;

export const liveChapterOfClipMockup = and(
  eq(chapters.id, clipMockups.chapterId),
  eq(chapters.archived, false)
);

export const readAnimatic = Effect.fn("readAnimatic")(function* (
  db: Database,
  videoId: string
) {
  const chapterRows = yield* makeDbCall(() =>
    db.query.chapters.findMany({
      where: and(eq(chapters.videoId, videoId), eq(chapters.archived, false)),
      orderBy: [asc(chapters.order), asc(chapters.id)],
    })
  );
  const mockupRows = yield* makeDbCall(() =>
    db
      .select({ clipMockup: clipMockups })
      .from(clipMockups)
      .leftJoin(chapters, liveChapterOfClipMockup)
      .where(
        and(eq(clipMockups.videoId, videoId), eq(clipMockups.archived, false))
      )
      .orderBy(...animaticOrderBy)
  );
  const live = new Set(chapterRows.map((c) => c.id));
  return {
    chapters: chapterRows,
    clipMockups: mockupRows.map(({ clipMockup }) =>
      clipMockup.chapterId !== null && live.has(clipMockup.chapterId)
        ? clipMockup
        : { ...clipMockup, chapterId: null }
    ),
  };
});

export const listAnimaticOrder = Effect.fn("listAnimaticOrder")(function* (
  db: Database,
  videoId: string
) {
  const animatic = yield* readAnimatic(db, videoId);
  const items: AnimaticOrderItem[] = animatic.clipMockups
    .filter((m) => m.chapterId === null)
    .map((m) => ({
      type: "clipMockup",
      id: m.id,
      order: m.order,
      chapterId: null,
    }));
  for (const chapter of animatic.chapters) {
    items.push({ type: "chapter", id: chapter.id, order: chapter.order });
    for (const m of animatic.clipMockups) {
      if (m.chapterId !== chapter.id) continue;
      items.push({
        type: "clipMockup",
        id: m.id,
        order: m.order,
        chapterId: chapter.id,
      });
    }
  }
  return items;
});

export const lockAnimatic = Effect.fn("lockAnimatic")(function* (
  db: Database,
  videoId: string
) {
  yield* makeDbCall(() =>
    db
      .select({ id: videos.id })
      .from(videos)
      .where(eq(videos.id, videoId))
      .for("update")
  );
});
