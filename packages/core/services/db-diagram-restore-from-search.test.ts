import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { DiagramOperationsService } from "./db-diagram-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { DiagramThumbnailStore } from "./diagram-thumbnail-store.js";
import {
  createTestDb,
  truncateAllTables,
  withQueryLog,
  type TestDb,
} from "../test-utils/test-db.js";
import type { TestDbClient } from "../test-utils/test-db.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
let client: TestDbClient;
let testLayer: Layer.Layer<DiagramOperationsService>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
  client = result.client;

  const drizzleLayer = Layer.succeed(DrizzleService, testDb as any);
  testLayer = DiagramOperationsService.Default.pipe(
    Layer.provide(drizzleLayer),
    Layer.provide(DiagramThumbnailStore.noop)
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const scene1 = {
  store: { "shape:a": { id: "a", x: 1 } },
  schema: { schemaVersion: 2 },
};
const scene2 = {
  store: { "shape:b": { id: "b", x: 2 } },
  schema: { schemaVersion: 2 },
};

describe("restoreFromSearch", () => {
  it.effect(
    "auto-preserves outgoing head and loads target scene onto head",
    () =>
      Effect.gen(function* () {
        const diagramOps = yield* DiagramOperationsService;
        const diagram = yield* diagramOps.createDiagram();

        yield* diagramOps.updateDiagramHead(diagram.id, scene1);
        const snapshot = yield* diagramOps.createSnapshot(diagram.id, {
          preserved: true,
        });

        yield* diagramOps.updateDiagramHead(diagram.id, scene2);

        const result = yield* diagramOps.restoreFromSearch(
          diagram.id,
          snapshot.id
        );

        expect(result.headScene).toEqual(scene1);

        const snapshots = yield* diagramOps.listSnapshots(diagram.id);
        const preservedSnapshots = snapshots.filter((s) => s.preserved);
        expect(preservedSnapshots).toHaveLength(2);
        const scene2Snapshot = snapshots.find((s) =>
          expect.objectContaining(scene2).asymmetricMatch(s.scene)
        );
        expect(scene2Snapshot).toBeDefined();
        expect(scene2Snapshot!.preserved).toBe(true);
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("no-op when head already matches the target snapshot", () =>
    Effect.gen(function* () {
      const diagramOps = yield* DiagramOperationsService;
      const diagram = yield* diagramOps.createDiagram();

      yield* diagramOps.updateDiagramHead(diagram.id, scene1);
      const snapshot = yield* diagramOps.createSnapshot(diagram.id, {
        preserved: true,
      });

      const snapshotsBefore = yield* diagramOps.listSnapshots(diagram.id);

      const result = yield* diagramOps.restoreFromSearch(
        diagram.id,
        snapshot.id
      );

      expect(result.headScene).toEqual(scene1);

      const snapshotsAfter = yield* diagramOps.listSnapshots(diagram.id);
      expect(snapshotsAfter).toHaveLength(snapshotsBefore.length);
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect(
    "does not create a duplicate when outgoing head matches an existing snapshot",
    () =>
      Effect.gen(function* () {
        const diagramOps = yield* DiagramOperationsService;
        const diagram = yield* diagramOps.createDiagram();

        yield* diagramOps.updateDiagramHead(diagram.id, scene1);
        const snap1 = yield* diagramOps.createSnapshot(diagram.id, {
          preserved: true,
        });

        yield* diagramOps.updateDiagramHead(diagram.id, scene2);
        const snap2 = yield* diagramOps.createSnapshot(diagram.id, {
          preserved: true,
        });

        yield* diagramOps.updateDiagramHead(diagram.id, scene1);

        yield* diagramOps.restoreFromSearch(diagram.id, snap2.id);

        const snapshots = yield* diagramOps.listSnapshots(diagram.id);
        expect(snapshots).toHaveLength(2);
        expect(snapshots.find((s) => s.id === snap1.id)!.preserved).toBe(true);
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("promotes a non-preserved matching snapshot to preserved", () =>
    Effect.gen(function* () {
      const diagramOps = yield* DiagramOperationsService;
      const diagram = yield* diagramOps.createDiagram();

      yield* diagramOps.updateDiagramHead(diagram.id, scene1);
      const unpinnedSnap = yield* diagramOps.createSnapshot(diagram.id, {
        preserved: false,
      });
      expect(unpinnedSnap.preserved).toBe(false);

      yield* diagramOps.updateDiagramHead(diagram.id, scene2);
      const targetSnap = yield* diagramOps.createSnapshot(diagram.id, {
        preserved: true,
      });

      yield* diagramOps.updateDiagramHead(diagram.id, scene1);

      yield* diagramOps.restoreFromSearch(diagram.id, targetSnap.id);

      const snapshots = yield* diagramOps.listSnapshots(diagram.id);
      const promotedSnap = snapshots.find((s) => s.id === unpinnedSnap.id)!;
      expect(promotedSnap.preserved).toBe(true);
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("fails with NotFoundError for non-existent snapshot", () =>
    Effect.gen(function* () {
      const diagramOps = yield* DiagramOperationsService;
      const diagram = yield* diagramOps.createDiagram();

      const result = yield* diagramOps
        .restoreFromSearch(diagram.id, "nonexistent-snapshot-id")
        .pipe(Effect.flip);
      expect(result._tag).toBe("NotFoundError");
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  // PGlite has one connection, so two transactions cannot interleave here:
  // this asserts the SQL the guarantee rests on, the same lock `snapshot add`
  // takes. The autosave PATCH (updateDiagramHead) locks the same row, so an
  // autosave either lands before the head is read (and is preserved) or waits
  // and is refused for a moved head; it is never silently overwritten.
  it("locks the Diagram row FOR UPDATE before it reads the head", async () => {
    const { diagramId, snapshotId } = await Effect.runPromise(
      Effect.gen(function* () {
        const diagramOps = yield* DiagramOperationsService;
        const diagram = yield* diagramOps.createDiagram();
        yield* diagramOps.updateDiagramHead(diagram.id, scene1);
        const snapshot = yield* diagramOps.createSnapshot(diagram.id, {
          preserved: true,
        });
        yield* diagramOps.updateDiagramHead(diagram.id, scene2);
        return { diagramId: diagram.id, snapshotId: snapshot.id };
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
    );

    const queries: string[] = [];
    const loggedDb = withQueryLog(client, (q) => queries.push(q.toLowerCase()));
    const loggedLayer = DiagramOperationsService.Default.pipe(
      Layer.provide(Layer.succeed(DrizzleService, loggedDb as any)),
      Layer.provide(DiagramThumbnailStore.noop)
    );
    await Effect.runPromise(
      DiagramOperationsService.pipe(
        Effect.flatMap((ops) => ops.restoreFromSearch(diagramId, snapshotId)),
        Effect.provide(Layer.merge(loggedLayer, ActingUser.test))
      )
    );

    const diagramQueries = queries.filter((q) =>
      q.includes(`"course-video-manager_diagram"`)
    );
    expect(diagramQueries[0]).toMatch(/^select .* for update$/);
  });
});
