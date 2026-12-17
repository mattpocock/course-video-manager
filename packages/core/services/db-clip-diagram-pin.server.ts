import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { clips, type diagramSnapshots } from "../db/schema.js";
import type { ActingUser } from "./acting-user.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import type { Database } from "./drizzle-service.server.js";
import { asOneEdit, recordEdit } from "./edit-log.server.js";

type DiagramSnapshot = typeof diagramSnapshots.$inferSelect;

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });

export const clipDiagramPinOperations = (
  db: Database,
  createSnapshot: (
    diagramId: string,
    opts: { thumbnailPng?: Buffer }
  ) => Effect.Effect<
    DiagramSnapshot,
    NotFoundError | UnknownDBServiceError,
    ActingUser
  >
) => {
  const pinNewSnapshot = Effect.fn("createSnapshotForClip")(function* (
    diagramId: string,
    clipId: string,
    opts: { thumbnailPng?: Buffer }
  ) {
    const snapshot = yield* createSnapshot(diagramId, {
      thumbnailPng: opts.thumbnailPng,
    });
    yield* makeDbCall(() =>
      db
        .update(clips)
        .set({ diagramSnapshotId: snapshot.id })
        .where(eq(clips.id, clipId))
    );
    return snapshot;
  });

  const createSnapshotForClip = (
    diagramId: string,
    clipId: string,
    opts: { thumbnailPng?: Buffer } = {}
  ) =>
    asOneEdit(db, pinNewSnapshot(diagramId, clipId, opts), () => [
      { kind: "diagram", id: diagramId, action: "update" },
      { kind: "clip", id: clipId, action: "update" },
    ]);

  const updateClipDiagramPin = Effect.fn("updateClipDiagramPin")(function* (
    clipId: string,
    diagramSnapshotId: string | null
  ) {
    const [clip] = yield* makeDbCall(() =>
      db
        .update(clips)
        .set({ diagramSnapshotId })
        .where(eq(clips.id, clipId))
        .returning()
    );
    if (!clip) {
      return yield* new NotFoundError({
        type: "updateClipDiagramPin",
        params: { clipId },
      });
    }
    yield* recordEdit(db, { kind: "clip", id: clipId, action: "update" });
    return clip;
  });

  return { createSnapshotForClip, updateClipDiagramPin };
};
