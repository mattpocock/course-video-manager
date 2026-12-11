import type { Database } from "./drizzle-service.server.js";
import { videos } from "../db/schema.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { mergeTimeline } from "../lib/timeline.js";
import {
  readTimeline,
  type TimelineChapter,
  type TimelineClipMockup,
  type TimelineItem,
} from "./db-timeline.server.js";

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

export const projectAnimatic = (items: readonly TimelineItem[]) => {
  const chapterRows: TimelineChapter[] = [];
  const mockupRows: TimelineClipMockup[] = [];
  let chapterId: string | null = null;
  for (const item of items) {
    if (item.type === "chapter") {
      chapterRows.push(item.data);
      chapterId = item.data.id;
    } else if (item.type === "clipMockup") {
      mockupRows.push({ ...item.data, chapterId });
    }
  }
  return { chapters: chapterRows, clipMockups: mockupRows };
};

export const readAnimatic = Effect.fn("readAnimatic")(function* (
  db: Database,
  videoId: string
) {
  return projectAnimatic(yield* readTimeline(db, videoId));
});

export const listAnimaticOrder = Effect.fn("listAnimaticOrder")(function* (
  db: Database,
  videoId: string
) {
  const animatic = yield* readAnimatic(db, videoId);
  return mergeTimeline({
    clips: [],
    chapters: animatic.chapters,
    clipMockups: animatic.clipMockups,
  }).map((item): AnimaticOrderItem =>
    item.type === "chapter"
      ? { type: "chapter", id: item.data.id, order: item.order }
      : {
          type: "clipMockup",
          id: item.data.id,
          order: item.order,
          chapterId: item.data.chapterId,
        }
  );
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
