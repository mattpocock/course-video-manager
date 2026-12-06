import type { Database } from "./drizzle-service.server.js";
import { chapters, clips } from "../db/schema.js";
import {
  AnimaticChapterRefusedError,
  NotFoundError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { generateKeyBetween } from "fractional-indexing";
import { compareOrderStrings } from "../lib/sort-by-order.js";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });

const timeline = (db: Database, videoId: string) =>
  Effect.gen(function* () {
    const clipRows = yield* makeDbCall(() =>
      db.query.clips.findMany({
        columns: { id: true, order: true },
        where: and(eq(clips.videoId, videoId), eq(clips.archived, false)),
      })
    );
    const chapterRows = yield* makeDbCall(() =>
      db.query.chapters.findMany({
        columns: { id: true, order: true },
        where: and(eq(chapters.videoId, videoId), eq(chapters.archived, false)),
      })
    );
    return [
      ...clipRows.map((c) => ({ ...c, type: "clip" as const })),
      ...chapterRows.map((c) => ({ ...c, type: "chapter" as const })),
    ].sort((a, b) => compareOrderStrings(a.order, b.order));
  });

export const chapterKeyAfter = Effect.fn("chapterKeyAfter")(function* (
  db: Database,
  videoId: string,
  afterChapterId: string | null
) {
  const items = yield* timeline(db, videoId);
  if (afterChapterId === null) {
    return generateKeyBetween(null, items[0]?.order ?? null);
  }
  const at = items.findIndex((item) => item.id === afterChapterId);
  const nextChapter = items.findIndex(
    (item, i) => i > at && item.type === "chapter"
  );
  const end = nextChapter === -1 ? items.length : nextChapter;
  return generateKeyBetween(
    items[end - 1]?.order ?? null,
    items[end]?.order ?? null
  );
});

export const insertChapter = Effect.fn("insertChapter")(function* (
  db: Database,
  videoId: string,
  name: string,
  order: string
) {
  const [row] = yield* makeDbCall(() =>
    db
      .insert(chapters)
      .values({ videoId, name, order, archived: false })
      .returning()
  );
  if (!row) {
    return yield* new UnknownDBServiceError({
      cause: "No chapter was returned from the database",
    });
  }
  return row;
});

export const requireChapterOfVideo = Effect.fn("requireChapterOfVideo")(
  function* (db: Database, videoId: string, chapterId: string) {
    const row = yield* makeDbCall(() =>
      db.query.chapters.findFirst({ where: eq(chapters.id, chapterId) })
    );
    if (!row || row.archived) {
      return yield* new NotFoundError({
        type: "chapter",
        params: { id: chapterId },
      });
    }
    if (row.videoId !== videoId) {
      return yield* new AnimaticChapterRefusedError({
        chapterId,
        message: `Chapter ${chapterId} belongs to another Video; a Clip Mockup only goes into a Chapter of its own Video (${videoId})`,
      });
    }
    return row;
  }
);
