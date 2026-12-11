import type { Database } from "./drizzle-service.server.js";
import { chapters } from "../db/schema.js";
import {
  AnimaticChapterRefusedError,
  NotFoundError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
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
