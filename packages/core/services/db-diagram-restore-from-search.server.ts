import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { diagramSnapshots } from "../db/schema.js";
import { hashHead } from "../lib/scene-hash.js";
import type { DiagramPrimitives } from "./db-diagram-agent-operations.server.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import type { Database } from "./drizzle-service.server.js";
import { lockDiagram } from "./lock-diagram.server.js";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });

export const restoreFromSearchIn = (
  db: Database,
  { storeSnapshot, restoreSnapshotToHead }: DiagramPrimitives
) =>
  Effect.fn("restoreFromSearch")(function* (
    diagramId: string,
    snapshotId: string
  ) {
    const diagram = yield* lockDiagram(db, diagramId, "restoreFromSearch");

    const snapshot = yield* makeDbCall(() =>
      db.query.diagramSnapshots.findFirst({
        where: and(
          eq(diagramSnapshots.id, snapshotId),
          eq(diagramSnapshots.diagramId, diagramId)
        ),
      })
    );

    if (!snapshot) {
      return yield* new NotFoundError({
        type: "restoreFromSearch",
        params: { diagramId, snapshotId },
      });
    }

    if (hashHead(diagram.headScene) === snapshot.contentHash) {
      return diagram;
    }

    if (diagram.headScene != null) {
      yield* storeSnapshot(diagramId, diagram.headScene, { preserved: true });
    }

    return yield* restoreSnapshotToHead(diagramId, snapshotId);
  });
