import { videos } from "@/db/schema";
import {
  momentsOf,
  shortDeleteProblem,
  shortMoveProblem,
} from "@/cli/commands/clip-mockup.short";
import { createClipMockupOperations } from "@cvm/core/services/db-clip-mockup-operations.server";
import {
  stepClipMockup,
  unarchiveClipMockups,
} from "@cvm/core/services/db-clip-mockup-editor.server";
import type { TimelineKey } from "@cvm/core/lib/timeline";
import { eq } from "drizzle-orm";
import { Data, Effect } from "effect";
import type { Database } from "@/services/drizzle-service.server";
import type { ClipServiceEventOf } from "./clip-service";
import {
  type LoggerAdapter,
  dbCall,
  getTimelineKeys,
  touchVideoUpdatedAt,
} from "./clip-service-handler.helpers";

export class ClipMockupShortOrderError extends Data.TaggedError(
  "ClipMockupShortOrderError"
)<{ reason: string }> {
  override get message() {
    return this.reason;
  }
}

const refuse = (problem: string | undefined) =>
  problem === undefined
    ? Effect.void
    : Effect.fail(new ClipMockupShortOrderError({ reason: problem }));

const isShort = (db: Database, videoId: string) =>
  dbCall(() =>
    db.query.videos.findFirst({
      where: eq(videos.id, videoId),
      columns: { format: true },
    })
  ).pipe(Effect.map((video) => video?.format === "short"));

const byVideo = (db: Database, ids: readonly string[]) =>
  createClipMockupOperations(db)
    .getClipMockupsByIds(ids)
    .pipe(
      Effect.map((rows) => [
        ...Map.groupBy(rows, (row) => row.videoId).entries(),
      ])
    );

export const archiveClipMockupsFromEditor = (
  db: Database,
  logger: LoggerAdapter,
  event: ClipServiceEventOf<"archive-clip-mockups">
) =>
  Effect.gen(function* () {
    const groups = yield* byVideo(db, event.clipMockupIds);
    for (const [videoId, rows] of groups) {
      if (!(yield* isShort(db, videoId))) continue;
      yield* refuse(
        shortDeleteProblem(
          momentsOf(yield* getTimelineKeys(db, videoId)),
          rows.map((row) => row.id)
        )
      );
    }
    yield* createClipMockupOperations(db).archiveClipMockups(
      event.clipMockupIds
    );
    for (const [videoId, rows] of groups) {
      yield* touchVideoUpdatedAt(db, videoId);
      logger.log(videoId, {
        type: "clip-mockups-archived",
        clipMockupIds: rows.map((row) => row.id),
      });
    }
  });

export const unarchiveClipMockupsFromEditor = (
  db: Database,
  logger: LoggerAdapter,
  event: ClipServiceEventOf<"unarchive-clip-mockups">
) =>
  Effect.gen(function* () {
    const rows = yield* unarchiveClipMockups(db, event.clipMockupIds);
    for (const [videoId, group] of Map.groupBy(rows, (row) => row.videoId)) {
      yield* touchVideoUpdatedAt(db, videoId);
      logger.log(videoId, {
        type: "clip-mockups-unarchived",
        clipMockupIds: group.map((row) => row.id),
      });
    }
  });

export const reorderClipMockup = (
  db: Database,
  logger: LoggerAdapter,
  event: ClipServiceEventOf<"reorder-clip-mockup">
) =>
  Effect.gen(function* () {
    const [group] = yield* byVideo(db, [event.clipMockupId]);
    if (group === undefined) return;
    const [videoId] = group;
    const short = yield* isShort(db, videoId);
    const moved = yield* stepClipMockup(
      db,
      event.clipMockupId,
      event.direction,
      (items: readonly TimelineKey[], beforeId) =>
        short
          ? refuse(shortMoveProblem(items, event.clipMockupId, beforeId))
          : Effect.void
    );
    if (!moved) return;
    yield* touchVideoUpdatedAt(db, videoId);
    logger.log(videoId, {
      type: "clip-mockup-reordered",
      clipMockupId: event.clipMockupId,
      direction: event.direction,
    });
  });
