import type { Database } from "./drizzle-service.server.js";
import { clipMockups } from "../db/schema.js";
import {
  AnimaticChapterRefusedError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import { and, asc, eq } from "drizzle-orm";
import { Effect } from "effect";
import { generateNKeysBetween } from "fractional-indexing";
import { lockAnimatic, readAnimatic } from "./db-animatic-order.server.js";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });

export const absorbChapterClipMockups = Effect.fn("absorbChapterClipMockups")(
  function* (
    db: Database,
    chapter: { readonly id: string; readonly videoId: string }
  ) {
    yield* lockAnimatic(db, chapter.videoId);
    const animatic = yield* readAnimatic(db, chapter.videoId);
    const moving = animatic.clipMockups.filter(
      (m) => m.chapterId === chapter.id
    );
    if (moving.length === 0) return;

    const at = animatic.chapters.findIndex((c) => c.id === chapter.id);
    const above = animatic.chapters[at - 1];
    const below = animatic.chapters[at + 1];
    const target = above ?? below;
    if (target === undefined) {
      return yield* new AnimaticChapterRefusedError({
        chapterId: chapter.id,
        message: `Chapter ${chapter.id} is its Video's only Chapter and holds ${moving.length} Clip Mockup(s); open another Chapter first, or delete them`,
      });
    }

    const own = yield* makeDbCall(() =>
      db.query.clipMockups.findMany({
        columns: { order: true },
        where: and(
          eq(clipMockups.chapterId, target.id),
          eq(clipMockups.archived, false)
        ),
        orderBy: asc(clipMockups.order),
      })
    );
    const keys =
      target === above
        ? generateNKeysBetween(own.at(-1)?.order ?? null, null, moving.length)
        : generateNKeysBetween(null, own[0]?.order ?? null, moving.length);

    for (const [i, m] of moving.entries()) {
      const order = keys[i];
      if (order === undefined) continue;
      yield* makeDbCall(() =>
        db
          .update(clipMockups)
          .set({ chapterId: target.id, order })
          .where(eq(clipMockups.id, m.id))
      );
    }
  }
);
