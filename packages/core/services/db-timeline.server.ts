import { and, asc, eq } from "drizzle-orm";
import { Effect } from "effect";
import { chapters, clipMockups, clips } from "../db/schema.js";
import { mergeTimeline, type TimelineEntry } from "../lib/timeline.js";
import type { Database } from "./drizzle-service.server.js";
import { UnknownDBServiceError } from "./db-service-errors.js";

export type TimelineClip = typeof clips.$inferSelect;
export type TimelineChapter = typeof chapters.$inferSelect;

export type TimelineClipMockup = typeof clipMockups.$inferSelect;

export type TimelineItem = TimelineEntry<
  TimelineClip,
  TimelineChapter,
  TimelineClipMockup
>;

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export const readTimeline = Effect.fn("readTimeline")(function* (
  db: Database,
  videoId: string
) {
  const clipRows = yield* makeDbCall(() =>
    db.query.clips.findMany({
      where: and(eq(clips.videoId, videoId), eq(clips.archived, false)),
    })
  );
  const chapterRows = yield* makeDbCall(() =>
    db.query.chapters.findMany({
      where: and(eq(chapters.videoId, videoId), eq(chapters.archived, false)),
    })
  );
  const clipMockupRows = yield* makeDbCall(() =>
    db.query.clipMockups.findMany({
      where: and(
        eq(clipMockups.videoId, videoId),
        eq(clipMockups.archived, false)
      ),
      orderBy: asc(clipMockups.id),
    })
  );
  return mergeTimeline({
    clips: clipRows,
    chapters: chapterRows,
    clipMockups: clipMockupRows,
  });
});
