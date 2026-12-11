import { Effect } from "effect";
import { requireChapterOfVideo } from "./db-animatic-chapters.server.js";
import { NotFoundError } from "./db-service-errors.js";
import type { Database } from "./drizzle-service.server.js";
import type { TimelineKey } from "../lib/timeline.js";
import {
  placementIndexIn,
  type ClipMockupPlacement,
} from "../lib/clip-mockup-placement.js";

export type { ClipMockupPlacement } from "../lib/clip-mockup-placement.js";

export const placementIndex = Effect.fn("placementIndex")(function* (
  db: Database,
  videoId: string,
  items: readonly TimelineKey[],
  placement: ClipMockupPlacement
) {
  if (placement.type === "end-of-chapter") {
    yield* requireChapterOfVideo(db, videoId, placement.chapterId);
  }
  const at = placementIndexIn(items, placement);
  if (at === -1) {
    const id =
      placement.type === "before" || placement.type === "after"
        ? placement.itemId
        : "";
    return yield* new NotFoundError({ type: "timelineItem", params: { id } });
  }
  return at;
});
