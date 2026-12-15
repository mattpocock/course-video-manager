import { DrizzleService, type Database } from "./drizzle-service.server.js";
import { videoPosts } from "../db/schema.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { Effect } from "effect";
import { now } from "../features/time/clock.js";

export type VideoPostPlatform = "youtube-shorts" | "buffer";

const makeDbCall = <T>(fn: () => Promise<T>) => {
  return Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });
};

const createVideoPostOperations = (db: Database) => {
  const createVideoPost = Effect.fn("createVideoPost")(function* (opts: {
    videoId: string;
    platform: VideoPostPlatform;
  }) {
    const results = yield* makeDbCall(() =>
      db
        .insert(videoPosts)
        .values({
          videoId: opts.videoId,
          platform: opts.platform,
        })
        .returning()
    );
    return results[0]!;
  });

  const listByVideoId = Effect.fn("listByVideoId")(function* (videoId: string) {
    return yield* makeDbCall(() =>
      db.query.videoPosts.findMany({
        where: eq(videoPosts.videoId, videoId),
      })
    );
  });

  /**
   * Every Video Post of every Video named, in one query, so a page showing
   * many Videos (the Shorts page) does not send one query per Video.
   */
  const listByVideoIds = Effect.fn("listByVideoIds")(function* (
    videoIds: readonly string[]
  ) {
    if (videoIds.length === 0) return [];
    return yield* makeDbCall(() =>
      db.query.videoPosts.findMany({
        where: inArray(videoPosts.videoId, [...videoIds]),
      })
    );
  });

  const updateRemoteInfo = Effect.fn("updateRemoteInfo")(function* (opts: {
    id: string;
    remoteId: string;
    remoteUrl: string | null;
  }) {
    const results = yield* makeDbCall(() =>
      db
        .update(videoPosts)
        .set({
          remoteId: opts.remoteId,
          remoteUrl: opts.remoteUrl,
        })
        .where(eq(videoPosts.id, opts.id))
        .returning()
    );
    return results[0]!;
  });

  const markPosted = Effect.fn("markPosted")(function* (id: string) {
    const results = yield* makeDbCall(() =>
      db
        .update(videoPosts)
        .set({ postedAt: now() })
        .where(eq(videoPosts.id, id))
        .returning()
    );
    return results[0]!;
  });

  /**
   * Remove a Video Post that never went out: its run knows the service
   * refused it (or it never reached the service), so a post check finds no
   * half-made post to Hold for.
   */
  const deleteUnpostedVideoPost = Effect.fn("deleteUnpostedVideoPost")(
    function* (id: string) {
      yield* makeDbCall(() =>
        db
          .delete(videoPosts)
          .where(and(eq(videoPosts.id, id), isNull(videoPosts.postedAt)))
      );
    }
  );

  return {
    createVideoPost,
    deleteUnpostedVideoPost,
    listByVideoId,
    listByVideoIds,
    updateRemoteInfo,
    markPosted,
  };
};

export class VideoPostOperationsService extends Effect.Service<VideoPostOperationsService>()(
  "VideoPostOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return createVideoPostOperations(db);
    }),
    dependencies: [],
  }
) {}
