import { DrizzleService, type Database } from "./drizzle-service.server.js";
import { clipLayersRelation } from "./clip-layers-relation.js";
import { clips, pitches, beats, videos } from "../db/schema.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";
import { bumpRev, type ExpectedRev } from "./stale-write-guard.server.js";
import { transactionalizeWrites } from "./with-db-transaction.server.js";
import { Effect } from "effect";
import { overlayExportRelation } from "./db-overlay-operations.server.js";
import { clipRecordingSessionRelation } from "./clip-recording-session-relation.js";

export type PitchState = "idle" | "scheduled" | "shipped";

/** The mutable copy/ranking fields of a Pitch (all optional; partial writes). */
export interface PitchFields {
  title?: string;
  description?: string;
  contentPlan?: string;
  youtubeTitle?: string;
  youtubeThumbnailDescription?: string;
  newsletterTitle?: string;
  tweet?: string;
  priority?: number;
  effort?: number;
}

/** Drop undefined keys so a partial patch only touches the fields provided. */
const prunePitchFields = (
  fields: PitchFields
): Record<string, string | number> => {
  const set: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) set[key] = value;
  }
  return set;
};

function derivePitchState(deliverableStatuses: string[]): PitchState {
  if (deliverableStatuses.length === 0) return "idle";
  const allTerminal = deliverableStatuses.every(
    (s) => s === "done" || s === "cancelled"
  );
  return allTerminal ? "shipped" : "scheduled";
}

const makeDbCall = <T>(fn: () => Promise<T>) => {
  return Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });
};

const createPitchOperations = (db: Database) => {
  const buildPitchFilters = (filters?: {
    priority?: number[];
    effort?: number[];
    archived?: boolean;
  }) => {
    const conditions = [
      eq(pitches.archived, filters?.archived ?? false),
      gt(pitches.title, ""),
    ];
    if (filters?.priority && filters.priority.length > 0) {
      conditions.push(inArray(pitches.priority, filters.priority));
    }
    if (filters?.effort && filters.effort.length > 0) {
      conditions.push(inArray(pitches.effort, filters.effort));
    }
    return and(...conditions);
  };

  const createPitch = Effect.fn("createPitch")(function* (
    fields: PitchFields = {}
  ) {
    // Insert the provided fields in ONE write (atomic): a titled pitch is born
    // with its title, never as a titleless row patched afterwards.
    const results = yield* makeDbCall(() =>
      db.insert(pitches).values(prunePitchFields(fields)).returning()
    );

    const pitch = results[0];

    if (!pitch) {
      return yield* new UnknownDBServiceError({
        cause: "No pitch was returned from the database",
      });
    }

    return pitch;
  });

  const listPitches = Effect.fn("listPitches")(function* (filters?: {
    state?: PitchState[];
    priority?: number[];
    effort?: number[];
    archived?: boolean;
  }) {
    const rows = yield* makeDbCall(() =>
      db.query.pitches.findMany({
        where: buildPitchFilters(filters),
        orderBy: [
          asc(pitches.priority),
          asc(pitches.effort),
          desc(pitches.createdAt),
        ],
        with: {
          deliverablesPitches: {
            with: {
              deliverable: {
                columns: { status: true, archived: true },
              },
            },
          },
        },
      })
    );

    const withState = rows.map((row) => {
      const { deliverablesPitches: dpLinks, ...rest } = row;
      const statuses = dpLinks.flatMap((dp) =>
        dp.deliverable && !dp.deliverable.archived
          ? [dp.deliverable.status]
          : []
      );
      return { ...rest, state: derivePitchState(statuses) };
    });

    if (filters?.state && filters.state.length > 0) {
      const allowed = new Set(filters.state);
      return withState.filter((p) => allowed.has(p.state));
    }

    return withState;
  });

  const listPitchesWithVideos = Effect.fn("listPitchesWithVideos")(
    function* (filters?: {
      state?: PitchState[];
      priority?: number[];
      effort?: number[];
      archived?: boolean;
    }) {
      const rows = yield* makeDbCall(() =>
        db.query.pitches.findMany({
          where: buildPitchFilters(filters),
          orderBy: [
            asc(pitches.priority),
            asc(pitches.effort),
            desc(pitches.createdAt),
          ],
          with: {
            videos: {
              where: eq(videos.archived, false),
              with: {
                clips: {
                  orderBy: asc(clips.order),
                  where: eq(clips.archived, false),
                  with: {
                    overlays: overlayExportRelation,
                    recordingSession: clipRecordingSessionRelation,
                    layers: clipLayersRelation,
                  },
                },
              },
            },
            deliverablesPitches: {
              with: {
                deliverable: {
                  columns: { status: true, archived: true },
                },
              },
            },
          },
        })
      );

      const withState = rows.map((row) => {
        const { deliverablesPitches: dpLinks, ...rest } = row;
        const statuses = dpLinks.flatMap((dp) =>
          dp.deliverable && !dp.deliverable.archived
            ? [dp.deliverable.status]
            : []
        );
        return { ...rest, state: derivePitchState(statuses) };
      });

      if (filters?.state && filters.state.length > 0) {
        const allowed = new Set(filters.state);
        return withState.filter((p) => allowed.has(p.state));
      }

      return withState;
    }
  );

  const getPitch = Effect.fn("getPitch")(function* (id: string) {
    const pitch = yield* makeDbCall(() =>
      db.query.pitches.findFirst({
        where: eq(pitches.id, id),
      })
    );

    if (!pitch) {
      return yield* new NotFoundError({
        type: "getPitch",
        params: { id },
      });
    }

    return pitch;
  });

  const getPitchWithVideos = Effect.fn("getPitchWithVideos")(function* (
    id: string
  ) {
    const pitch = yield* makeDbCall(() =>
      db.query.pitches.findFirst({
        where: eq(pitches.id, id),
        with: {
          videos: {
            where: eq(videos.archived, false),
            with: {
              // Where the Video sits in a Course, when it belongs to a Lesson:
              // the links the Pitch page copies name the whole hierarchy, and
              // its export is looked for under the Course, where it is written.
              lesson: {
                columns: { id: true },
                with: {
                  section: {
                    columns: { id: true },
                    with: {
                      repoVersion: {
                        columns: { repoId: true },
                        with: { repo: { columns: { id: true } } },
                      },
                    },
                  },
                },
              },
              clips: {
                orderBy: asc(clips.order),
                where: eq(clips.archived, false),
                with: {
                  overlays: overlayExportRelation,
                  recordingSession: clipRecordingSessionRelation,
                  layers: clipLayersRelation,
                },
              },
              beats: {
                columns: {
                  id: true,
                  kind: true,
                  title: true,
                  description: true,
                  order: true,
                  videoId: true,
                  rev: true,
                },
                orderBy: asc(beats.order),
                where: eq(beats.archived, false),
              },
            },
          },
          deliverablesPitches: {
            with: {
              deliverable: {
                columns: { status: true, archived: true },
              },
            },
          },
        },
      })
    );

    if (!pitch) {
      return yield* new NotFoundError({
        type: "getPitchWithVideos",
        params: { id },
      });
    }

    const { deliverablesPitches: dpLinks, ...rest } = pitch;
    const statuses = dpLinks.flatMap((dp) =>
      dp.deliverable && !dp.deliverable.archived ? [dp.deliverable.status] : []
    );
    return { ...rest, state: derivePitchState(statuses) };
  });

  const updatePitchField = Effect.fn("updatePitchField")(function* (
    id: string,
    field: string,
    value: string | number | boolean,
    expectedRev: ExpectedRev
  ) {
    yield* bumpRev(db, "pitch", id, expectedRev);
    const results = yield* makeDbCall(() =>
      db
        .update(pitches)
        .set({ [field]: value, updatedAt: new Date() })
        .where(eq(pitches.id, id))
        .returning()
    );

    const pitch = results[0];

    if (!pitch) {
      return yield* new NotFoundError({
        type: "updatePitchField",
        params: { id, field },
      });
    }

    return pitch;
  });

  /**
   * Patch a Pitch's copy/ranking fields in one write. Only the keys present in
   * `fields` are updated (undefined keys are dropped), so this is a partial
   * update — the caller passes exactly the fields it wants to change. Bumps
   * updatedAt and returns the updated row; NotFoundError when the id is absent.
   *
   * Unlike updatePitchField (single, stringly-typed field), this is the typed
   * multi-field updater used by the CLI's `pitch create` / `pitch update`.
   */
  const updatePitch = Effect.fn("updatePitch")(function* (
    id: string,
    fields: PitchFields,
    expectedRev: ExpectedRev
  ) {
    const set = prunePitchFields(fields);
    yield* bumpRev(db, "pitch", id, expectedRev);

    const results = yield* makeDbCall(() =>
      db
        .update(pitches)
        .set({ ...set, updatedAt: new Date() })
        .where(eq(pitches.id, id))
        .returning()
    );

    const pitch = results[0];

    if (!pitch) {
      return yield* new NotFoundError({
        type: "updatePitch",
        params: { id },
      });
    }

    return pitch;
  });

  const createVideoFromPitch = Effect.fn("createVideoFromPitch")(function* (
    pitchId: string
  ) {
    const pitch = yield* makeDbCall(() =>
      db.query.pitches.findFirst({
        where: eq(pitches.id, pitchId),
      })
    );

    if (!pitch) {
      return yield* new NotFoundError({
        type: "createVideoFromPitch",
        params: { pitchId },
      });
    }

    const results = yield* makeDbCall(() =>
      db
        .insert(videos)
        .values({
          title: pitch.title,
          originalFootagePath: "",
          lessonId: null,
          pitchId,
        })
        .returning()
    );

    const video = results[0];

    if (!video) {
      return yield* new UnknownDBServiceError({
        cause: "No video was returned from the database",
      });
    }

    return video;
  });

  const deletePitch = Effect.fn("deletePitch")(function* (id: string) {
    yield* makeDbCall(() =>
      db.update(videos).set({ pitchId: null }).where(eq(videos.pitchId, id))
    );

    yield* makeDbCall(() => db.delete(pitches).where(eq(pitches.id, id)));
  });

  return {
    createPitch,
    listPitches,
    listPitchesWithVideos,
    getPitch,
    getPitchWithVideos,
    updatePitchField,
    updatePitch,
    createVideoFromPitch,
    deletePitch,
  };
};

export class PitchOperationsService extends Effect.Service<PitchOperationsService>()(
  "PitchOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return transactionalizeWrites(db, createPitchOperations, [
        "updatePitchField",
        "updatePitch",
      ]);
    }),
  }
) {}
