import { DrizzleService, type Database } from "./drizzle-service.server.js";
import { chapters, clipMockups, videos } from "../db/schema.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import { and, eq, inArray } from "drizzle-orm";
import { Effect } from "effect";
import { generateKeyBetween } from "fractional-indexing";
import {
  animaticOrderBy,
  listAnimaticOrder,
  liveChapterOfClipMockup,
  lockAnimatic,
  readAnimatic,
} from "./db-animatic-order.server.js";
import {
  chapterKeyAfter,
  insertChapter,
  requireChapterOfVideo,
} from "./db-animatic-chapters.server.js";
import { requireDraftForVideo } from "./draft-guard.server.js";
import { transactionalizeWrites } from "./with-db-transaction.server.js";
import { bumpRev, type ExpectedRev } from "./stale-write-guard.server.js";
import { createEnqueueJobOperations } from "./db-job-enqueue.server.js";
import {
  CLIP_MOCKUP_VOICE_JOB_KIND,
  CLIP_MOCKUP_VOICE_POLICY,
} from "../features/clip-mockups/voice-status.js";
import {
  liveVoiceJobCovers,
  voiceJobRequests,
} from "../features/clip-mockups/voice-job-cover.js";

/**
 * Row-level operations for Clip Mockups — one still image and one spoken line
 * belonging to a Video, ordered like a Beat.
 *
 * DELIBERATELY ONLY THE ROW. The frame itself is a PNG under
 * `{CLIP_MOCKUP_DIR}/{video.lineageId}/` and `imagePath` is relative to that
 * directory, but nothing here ever touches a disk: `@cvm/core` is deployed to
 * a box that has none. Copying the PNG in, resolving the directory and
 * refusing a path that escapes it all live in `apps/local`, which is where the
 * machine is. What this service guarantees is the ordering — the same
 * fractional-index keys `BeatOperationsService` uses, so a Clip Mockup can be
 * repositioned by the same `--before`/`--after` anchoring.
 *
 * A CLIP MOCKUP LIVES INSIDE A REAL CHAPTER of its Video (ADR 0065). Its key
 * orders it among the Clip Mockups of that Chapter only, and every write that
 * computes one runs under `lockAnimatic`, so two writers on one Video can
 * never compute the same key. Every write goes through the Draft guard.
 *
 * THE VOICE JOB IS QUEUED HERE, in the same transaction as the rows it
 * voices: `createClipMockups` and `updateClipMockups` each queue one
 * `clip-mockup-voice` Job per Video for their `pending` Clip Mockups, so a
 * caller makes one request and nothing else opens a connection to queue it.
 */

/**
 * The measured voicing of a Clip Mockup's line: where the WAV landed
 * (relative to `{CLIP_MOCKUP_DIR}/{video.lineageId}/`, like `imagePath`) and
 * how many seconds it runs. A FLOAT — the whole Animatic's run time is the sum
 * of these, and rounding each one drifts by minutes over a Lesson.
 */
export interface ClipMockupSpeech {
  readonly audioPath: string;
  readonly durationSeconds: number;
}

/**
 * One row of a `createClipMockups` run: a moment, or a new real Chapter that
 * the moments after it land in. A moment carries no speech: its voice is made
 * afterwards, by the `clip-mockup-voice` Job, so it is created `pending`.
 */
export type ClipMockupBatchEntry =
  | {
      readonly type: "clipMockup";
      readonly line: string;
      readonly imagePath: string;
    }
  | { readonly type: "chapter"; readonly name: string };

/**
 * Where `moveClipMockup` puts a Clip Mockup: right before another one (in
 * that one's Chapter), or at the end of a Chapter of the same Video.
 */
export type ClipMockupPlacement =
  | { readonly type: "before"; readonly clipMockupId: string }
  | { readonly type: "end-of-chapter"; readonly chapterId: string };

/** One `updateClipMockups` edit. Anything left out is left as it is. */
export interface ClipMockupEdit {
  readonly id: string;
  readonly imagePath?: string;
  /** New words: the old voice is dropped and the row goes back to `pending`. */
  readonly say?: { readonly line: string };
  /**
   * Put a voice that is not `ready` back to `pending` (clearing its error), so
   * a new `clip-mockup-voice` Job makes it. A `ready` voice is left alone.
   */
  readonly requeueVoice?: boolean;
  readonly expectedRev: ExpectedRev;
}

type ClipMockupRow = typeof clipMockups.$inferSelect;
type ChapterRow = typeof chapters.$inferSelect;

/** A created row, tagged with its noun — the `type` `list --with-chapters` uses. */
export type CreatedAnimaticRow =
  | ({ readonly type: "clipMockup" } & ClipMockupRow)
  | ({ readonly type: "chapter" } & ChapterRow);

const noRowReturned = (noun: string) =>
  new UnknownDBServiceError({
    cause: `No ${noun} was returned from the database`,
  });

const makeDbCall = <T>(fn: () => Promise<T>) => {
  return Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });
};

const createClipMockupOperations = (db: Database) => {
  /** Non-archived Clip Mockups of a Video, in Animatic order. */
  const listClipMockupsByVideoId = (videoId: string) =>
    readAnimatic(db, videoId).pipe(Effect.map((a) => a.clipMockups));

  /** A Video's active Chapters and Clip Mockups, in Animatic order. */
  const readAnimaticOfVideo = (videoId: string) => readAnimatic(db, videoId);

  /** Each Chapter, then its Clip Mockups, as one list of ids and keys. */
  const listAnimaticOrderOfVideo = (videoId: string) =>
    listAnimaticOrder(db, videoId);

  /**
   * The speech durations of every non-archived Clip Mockup across several
   * Videos, in one read — what the Animatic's Section clock sums. Only the two
   * columns it needs: a Section's worth of full rows is of no use to it.
   */
  const listClipMockupDurationsByVideoIds = (videoIds: readonly string[]) =>
    videoIds.length === 0
      ? Effect.succeed(
          [] as {
            videoId: string;
            line: string;
            durationSeconds: number | null;
          }[]
        )
      : makeDbCall(() =>
          db.query.clipMockups.findMany({
            columns: { videoId: true, line: true, durationSeconds: true },
            where: and(
              inArray(clipMockups.videoId, [...videoIds]),
              eq(clipMockups.archived, false)
            ),
          })
        );

  /**
   * Which of these Videos have at least one non-archived Clip Mockup — the
   * Videos the Animatic's keys can walk to. One distinct read over the whole
   * Course, so it stays cheap on a page that polls.
   */
  const listVideoIdsWithClipMockups = (videoIds: readonly string[]) =>
    videoIds.length === 0
      ? Effect.succeed([] as string[])
      : makeDbCall(() =>
          db
            .selectDistinct({ videoId: clipMockups.videoId })
            .from(clipMockups)
            .where(
              and(
                inArray(clipMockups.videoId, [...videoIds]),
                eq(clipMockups.archived, false)
              )
            )
        ).pipe(Effect.map((rows) => rows.map((row) => row.videoId)));

  /**
   * The Clip Mockups with these ids, archived or not — the caller decides
   * what an archived one means. Missing ids are simply absent.
   */
  const getClipMockupsByIds = (ids: ReadonlyArray<string>) =>
    ids.length === 0
      ? Effect.succeed([] as ClipMockupRow[])
      : makeDbCall(() =>
          db.query.clipMockups.findMany({
            where: inArray(clipMockups.id, [...ids]),
          })
        );

  /**
   * Queue the voice of every `pending` Clip Mockup named: one
   * `clip-mockup-voice` Job per Video, keyed by each row's line. A row whose
   * line a live Job will already voice queues nothing (`liveVoiceJobCovers`),
   * so a picture-only update of a row being voiced adds no Job. The Sidecar
   * finds the Job on its next poll; the CLI nudges it to look at once.
   */
  const queueVoices = (rows: ReadonlyArray<ClipMockupRow>) =>
    Effect.forEach(
      voiceJobRequests(rows.filter((r) => r.voiceStatus === "pending")),
      (request) =>
        createEnqueueJobOperations(db)
          .enqueueJob({
            id: null,
            kind: CLIP_MOCKUP_VOICE_JOB_KIND,
            title: request.title,
            lane: CLIP_MOCKUP_VOICE_POLICY.lane,
            params: request.params,
            maxAttempts: CLIP_MOCKUP_VOICE_POLICY.maxAttempts,
            dependsOn: null,
            subject: request.subject,
            coveredBy: (live) => liveVoiceJobCovers(request.params, live),
          })
          .pipe(
            // Only a caller-chosen Job id can be taken; this one is fresh.
            Effect.catchTag(
              "JobIdTakenError",
              (e) => new UnknownDBServiceError({ cause: e })
            )
          ),
      { discard: true }
    );

  /**
   * What addresses each Video's Exported Animatic — its Clip Mockups' two
   * file names and measured length, in Animatic order — across several
   * Videos in one read. The export garbage collector asks it for a whole
   * Draft or Commit at once.
   */
  const listAnimaticExportRowsByVideoIds = (videoIds: readonly string[]) =>
    videoIds.length === 0
      ? Effect.succeed(
          [] as {
            videoId: string;
            imagePath: string;
            audioPath: string | null;
            durationSeconds: number | null;
          }[]
        )
      : makeDbCall(() =>
          db
            .select({
              videoId: clipMockups.videoId,
              imagePath: clipMockups.imagePath,
              audioPath: clipMockups.audioPath,
              durationSeconds: clipMockups.durationSeconds,
            })
            .from(clipMockups)
            .leftJoin(chapters, liveChapterOfClipMockup)
            .where(
              and(
                inArray(clipMockups.videoId, [...videoIds]),
                eq(clipMockups.archived, false)
              )
            )
            .orderBy(...animaticOrderBy)
        );

  const requireClipMockup = (id: string) =>
    Effect.gen(function* () {
      const row = yield* makeDbCall(() =>
        db.query.clipMockups.findFirst({ where: eq(clipMockups.id, id) })
      );
      if (!row) {
        return yield* new NotFoundError({ type: "clipMockup", params: { id } });
      }
      return row;
    });

  /**
   * Add a run of rows to a Video's Animatic, in the order given, in ONE
   * transaction: all of them, or none. Clip Mockups land at the end of
   * `startChapterId`, or of the Video's last Chapter when it is `null`; a
   * Video with no Chapter first gets one named "Intro" at its start. A
   * `chapter` entry opens a new real Chapter right after the current one, and
   * the Clip Mockups after it land in it. Each Clip Mockup is born with its
   * voice `pending`, and its `clip-mockup-voice` Job is queued in the same
   * transaction.
   */
  const createClipMockups = Effect.fn("createClipMockups")(function* (
    videoId: string,
    entries: ReadonlyArray<ClipMockupBatchEntry>,
    startChapterId: string | null
  ) {
    yield* requireDraftForVideo(db, videoId);
    yield* lockAnimatic(db, videoId);
    const animatic = yield* readAnimatic(db, videoId);

    const lastKeyOf = new Map<string, string>();
    for (const m of animatic.clipMockups) {
      if (m.chapterId !== null) lastKeyOf.set(m.chapterId, m.order);
    }

    let current: string | null =
      startChapterId === null
        ? (animatic.chapters.at(-1)?.id ?? null)
        : (yield* requireChapterOfVideo(db, videoId, startChapterId)).id;

    const created: CreatedAnimaticRow[] = [];
    const openChapter = (name: string, after: string | null) =>
      Effect.gen(function* () {
        const order = yield* chapterKeyAfter(db, videoId, after);
        const row = yield* insertChapter(db, videoId, name, order);
        return row;
      });

    for (const entry of entries) {
      if (entry.type === "chapter") {
        const row = yield* openChapter(entry.name, current);
        created.push({ type: "chapter", ...row });
        current = row.id;
        continue;
      }
      if (current === null) {
        current = (yield* openChapter("Intro", null)).id;
      }
      const chapterId: string = current;
      const order = generateKeyBetween(lastKeyOf.get(chapterId) ?? null, null);
      lastKeyOf.set(chapterId, order);
      const [row] = yield* makeDbCall(() =>
        db
          .insert(clipMockups)
          .values({
            videoId,
            chapterId,
            line: entry.line,
            imagePath: entry.imagePath,
            audioPath: null,
            durationSeconds: null,
            voiceStatus: "pending",
            voiceError: null,
            order,
          })
          .returning()
      );
      if (!row) return yield* noRowReturned("clip mockup");
      created.push({ type: "clipMockup", ...row });
    }
    yield* queueVoices(
      created.flatMap((r) => (r.type === "clipMockup" ? [r] : []))
    );
    return created;
  });

  /**
   * Change the line, the frame, or both, of several Clip Mockups in ONE
   * transaction — all of the edits, or none. The rows may belong to different
   * Videos: a round of notes on a Section is one call.
   *
   * New WORDS drop the old speech (`say`): the row goes back to a `pending`
   * voice with no `audioPath` and no `durationSeconds`, so it can never claim a
   * run time measured off words it no longer says. The `clip-mockup-voice`
   * Job that voices it is queued in the same transaction, for every row left
   * `pending`. A new frame is only a new `imagePath` — the caller that owns
   * the disk writes the PNG first, and the old one is left where it is, because
   * an orphan PNG costs nothing.
   *
   * Each edit checks and bumps its own row's Rev; one stale edit refuses the
   * whole batch. No order key changes here, so no Animatic is locked.
   */
  const updateClipMockups = Effect.fn("updateClipMockups")(function* (
    edits: ReadonlyArray<ClipMockupEdit>
  ) {
    const updated: ClipMockupRow[] = [];
    for (const edit of edits) {
      const current = yield* requireClipMockup(edit.id);
      yield* requireDraftForVideo(db, current.videoId);
      if (current.archived) {
        return yield* new NotFoundError({
          type: "clipMockup",
          params: { id: edit.id },
        });
      }
      const changes: Partial<typeof clipMockups.$inferInsert> = {
        ...(edit.imagePath === undefined ? {} : { imagePath: edit.imagePath }),
        ...(edit.say === undefined
          ? {}
          : {
              line: edit.say.line,
              audioPath: null,
              durationSeconds: null,
              voiceStatus: "pending",
              voiceError: null,
            }),
        ...(edit.say === undefined &&
        edit.requeueVoice === true &&
        current.voiceStatus !== "ready"
          ? { voiceStatus: "pending", voiceError: null }
          : {}),
      };
      yield* bumpRev(db, "clipMockup", edit.id, edit.expectedRev);
      // A re-queue of a voice that is already ready changes nothing else.
      if (Object.keys(changes).length === 0) {
        updated.push(yield* requireClipMockup(edit.id));
        continue;
      }
      const [row] = yield* makeDbCall(() =>
        db
          .update(clipMockups)
          .set(changes)
          .where(eq(clipMockups.id, edit.id))
          .returning()
      );
      if (!row) return yield* noRowReturned("clip mockup");
      updated.push(row);
    }
    yield* queueVoices(updated);
    return updated;
  });

  /**
   * Reposition a Clip Mockup within or between the Chapters of its own Video:
   * right before another Clip Mockup, or at the end of a Chapter. Its frame
   * lives under its Video's `lineageId`, so it never leaves its Video.
   * Reordering touches `order` and `chapterId` and nothing else.
   */
  const moveClipMockup = Effect.fn("moveClipMockup")(function* (
    id: string,
    placement: ClipMockupPlacement
  ) {
    const row = yield* requireClipMockup(id);
    yield* requireDraftForVideo(db, row.videoId);
    yield* lockAnimatic(db, row.videoId);

    const items = (yield* listAnimaticOrder(db, row.videoId)).flatMap((item) =>
      item.type === "clipMockup" && item.id !== id ? [item] : []
    );
    const chapterId =
      placement.type === "end-of-chapter"
        ? (yield* requireChapterOfVideo(db, row.videoId, placement.chapterId))
            .id
        : items.find((item) => item.id === placement.clipMockupId)?.chapterId;
    if (chapterId === undefined || chapterId === null) {
      return yield* new NotFoundError({
        type: "clipMockup",
        params: {
          id: placement.type === "before" ? placement.clipMockupId : id,
        },
      });
    }

    const siblings = items.filter((item) => item.chapterId === chapterId);
    const at =
      placement.type === "before"
        ? siblings.findIndex((item) => item.id === placement.clipMockupId)
        : siblings.length;
    const order = generateKeyBetween(
      siblings[at - 1]?.order ?? null,
      siblings[at]?.order ?? null
    );

    yield* makeDbCall(() =>
      db
        .update(clipMockups)
        .set({ order, chapterId })
        .where(eq(clipMockups.id, id))
    );

    return yield* requireClipMockup(id);
  });

  /**
   * Archive several Clip Mockups in ONE statement — all of them, or none —
   * and return the archived rows, in the order asked (a repeated id once). As
   * with a Beat, archived == deleted: they leave the Animatic and there is no
   * restore verb. An id that is missing or already archived is a
   * NotFoundError naming it, and nothing is archived. One id is a batch of
   * one. The PNGs on disk are deliberately left alone — the row is the state,
   * and an orphan frame costs nothing.
   */
  const archiveClipMockups = Effect.fn("archiveClipMockups")(function* (
    ids: ReadonlyArray<string>
  ) {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [] as ClipMockupRow[];
    for (const videoId of new Set(
      (yield* getClipMockupsByIds(unique)).map((r) => r.videoId)
    )) {
      yield* requireDraftForVideo(db, videoId);
    }
    const rows = yield* makeDbCall(() =>
      db
        .update(clipMockups)
        .set({ archived: true })
        .where(
          and(inArray(clipMockups.id, unique), eq(clipMockups.archived, false))
        )
        .returning()
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    const missing = unique.find((id) => !byId.has(id));
    if (missing !== undefined) {
      return yield* new NotFoundError({
        type: "clipMockup",
        params: { id: missing },
      });
    }
    return unique.map((id) => byId.get(id)!);
  });

  /**
   * How many active Clip Mockups each of these Videos has, one row per Video
   * that has any. Publish Readiness reads it to name the shipping Videos that
   * still hold an Animatic. Kept out of the publish tree read on purpose: that
   * read never loads a Clip Mockup.
   */
  const noActiveClipMockupCounts: ReadonlyArray<{
    readonly videoId: string;
    readonly clipMockupCount: number;
  }> = [];
  const countActiveClipMockupsByVideoIds = (videoIds: readonly string[]) =>
    videoIds.length === 0
      ? Effect.succeed(noActiveClipMockupCounts)
      : makeDbCall(() =>
          db
            .select({ videoId: clipMockups.videoId })
            .from(clipMockups)
            .where(
              and(
                inArray(clipMockups.videoId, [...videoIds]),
                eq(clipMockups.archived, false)
              )
            )
        ).pipe(
          Effect.map((rows) => {
            const counts = new Map<string, number>();
            for (const { videoId } of rows) {
              counts.set(videoId, (counts.get(videoId) ?? 0) + 1);
            }
            return [...counts].map(([videoId, clipMockupCount]) => ({
              videoId,
              clipMockupCount,
            }));
          })
        );

  /**
   * CLEAR ANIMATIC: archive every active Clip Mockup of one Video, once it is
   * filmed (ADR 0065). Archived, not deleted, like `archiveClipMockups`, and
   * the Video's Chapters and Clips are left exactly as they are. Draft only:
   * a Commit's Video is refused. A Video with none left is a no-op (0).
   */
  const clearAnimatic = Effect.fn("clearAnimatic")(function* (videoId: string) {
    const video = yield* makeDbCall(() =>
      db.query.videos.findFirst({
        where: eq(videos.id, videoId),
        columns: { id: true },
      })
    );
    if (!video) {
      return yield* new NotFoundError({
        type: "video",
        params: { id: videoId },
      });
    }
    yield* requireDraftForVideo(db, videoId);
    const rows = yield* makeDbCall(() =>
      db
        .update(clipMockups)
        .set({ archived: true })
        .where(
          and(eq(clipMockups.videoId, videoId), eq(clipMockups.archived, false))
        )
        .returning({ id: clipMockups.id })
    );
    return { videoId, archived: rows.length };
  });

  return {
    listClipMockupsByVideoId,
    readAnimatic: readAnimaticOfVideo,
    listAnimaticOrder: listAnimaticOrderOfVideo,
    listClipMockupDurationsByVideoIds,
    listVideoIdsWithClipMockups,
    countActiveClipMockupsByVideoIds,
    listAnimaticExportRowsByVideoIds,
    getClipMockupById: requireClipMockup,
    getClipMockupsByIds,
    createClipMockups,
    updateClipMockups,
    moveClipMockup,
    archiveClipMockups,
    clearAnimatic,
  };
};

export class ClipMockupOperationsService extends Effect.Service<ClipMockupOperationsService>()(
  "ClipMockupOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      // One transaction per call: a batch lands whole or not at all, and the
      // Animatic lock is held until the keys it protects are committed.
      return transactionalizeWrites(db, createClipMockupOperations, [
        "createClipMockups",
        "updateClipMockups",
        "moveClipMockup",
        "archiveClipMockups",
        "clearAnimatic",
      ]);
    }),
  }
) {}
