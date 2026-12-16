import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { DiagramOperationsService } from "./db-diagram-operations.server.js";
import { VideoOperationsService } from "./db-video-operations.server.js";
import { ClipOperationsService } from "./db-clip-operations.server.js";
import { CourseOperationsService } from "./db-course-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { DiagramThumbnailStore } from "./diagram-thumbnail-store.js";
import { hashScene } from "../lib/scene-hash.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
let testLayer: Layer.Layer<
  | DiagramOperationsService
  | VideoOperationsService
  | ClipOperationsService
  | CourseOperationsService
  | ActingUser
>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;

  const drizzleLayer = Layer.succeed(DrizzleService, testDb as any);
  testLayer = Layer.mergeAll(
    ActingUser.test,
    DiagramOperationsService.Default,
    VideoOperationsService.Default,
    ClipOperationsService.Default,
    CourseOperationsService.Default
  ).pipe(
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

describe("listSnapshots", () => {
  it.effect("returns snapshots for a diagram ordered by createdAt asc", () =>
    Effect.gen(function* () {
      const diagramOps = yield* DiagramOperationsService;
      const diagram = yield* diagramOps.createDiagram();

      yield* diagramOps.updateDiagramHead(diagram.id, scene1);
      const s1 = yield* diagramOps.createSnapshot(diagram.id, {
        preserved: true,
      });

      yield* diagramOps.updateDiagramHead(diagram.id, scene2);
      const s2 = yield* diagramOps.createSnapshot(diagram.id, {
        preserved: true,
      });

      const snapshots = yield* diagramOps.listSnapshots(diagram.id);

      expect(snapshots).toHaveLength(2);
      expect(snapshots[0]!.id).toBe(s1.id);
      expect(snapshots[1]!.id).toBe(s2.id);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("does not return snapshots from other diagrams", () =>
    Effect.gen(function* () {
      const diagramOps = yield* DiagramOperationsService;
      const d1 = yield* diagramOps.createDiagram();
      const d2 = yield* diagramOps.createDiagram();

      yield* diagramOps.updateDiagramHead(d1.id, scene1);
      yield* diagramOps.createSnapshot(d1.id, { preserved: true });

      yield* diagramOps.updateDiagramHead(d2.id, scene2);
      yield* diagramOps.createSnapshot(d2.id, { preserved: true });

      const snapshots = yield* diagramOps.listSnapshots(d1.id);
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0]!.diagramId).toBe(d1.id);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("returns both preserved and non-preserved snapshots", () =>
    Effect.gen(function* () {
      const diagramOps = yield* DiagramOperationsService;
      const diagram = yield* diagramOps.createDiagram();

      yield* diagramOps.updateDiagramHead(diagram.id, scene1);
      yield* diagramOps.createSnapshot(diagram.id, { preserved: true });

      yield* diagramOps.updateDiagramHead(diagram.id, scene2);
      yield* diagramOps.createSnapshot(diagram.id, { preserved: false });

      const snapshots = yield* diagramOps.listSnapshots(diagram.id);
      expect(snapshots).toHaveLength(2);
      expect(snapshots.map((s) => s.preserved)).toEqual([true, false]);
    }).pipe(Effect.provide(testLayer))
  );
});

describe("createSnapshot with a scene", () => {
  it.effect(
    "keeps the given drawing as a snapshot and leaves the head alone",
    () =>
      Effect.gen(function* () {
        const diagramOps = yield* DiagramOperationsService;
        const diagram = yield* diagramOps.createDiagram();
        yield* diagramOps.updateDiagramHead(diagram.id, scene1);

        const kept = yield* diagramOps.createSnapshot(diagram.id, {
          preserved: true,
          scene: scene2,
        });

        expect(kept.scene).toEqual(scene2);
        expect(kept.preserved).toBe(true);
        const after = yield* diagramOps.getDiagram(diagram.id);
        expect(after.headScene).toEqual(scene1);
      }).pipe(Effect.provide(testLayer))
  );
});

describe("listSnapshotsWithClips", () => {
  it.effect("returns snapshots with their pinning clips", () =>
    Effect.gen(function* () {
      const diagramOps = yield* DiagramOperationsService;
      const videoOps = yield* VideoOperationsService;
      const clipOps = yield* ClipOperationsService;
      const diagram = yield* diagramOps.createDiagram();
      yield* diagramOps.updateDiagramHead(diagram.id, scene1);

      const video = yield* videoOps.createStandaloneVideo({
        title: "test-video.mp4",
        format: "landscape",
      });
      const clips = yield* clipOps.appendClips({
        videoId: video.id,
        insertionPoint: { type: "start" },
        clips: [{ inputVideo: "test.mp4", startTime: 0, endTime: 10 }],
      });
      const clip = clips[0]!;

      const snapshot = yield* diagramOps.createSnapshotForClip(
        diagram.id,
        clip.id
      );

      const result = yield* diagramOps.listSnapshotsWithClips(diagram.id);
      expect(result).toHaveLength(1);
      expect(result[0]!.id).toBe(snapshot.id);
      expect(result[0]!.clips).toHaveLength(1);
      expect(result[0]!.clips[0]!.id).toBe(clip.id);
    }).pipe(Effect.provide(testLayer))
  );
});

describe("restoreSnapshotToHead", () => {
  it.effect("copies snapshot scene into diagram headScene", () =>
    Effect.gen(function* () {
      const diagramOps = yield* DiagramOperationsService;
      const diagram = yield* diagramOps.createDiagram();

      yield* diagramOps.updateDiagramHead(diagram.id, scene1);
      const snapshot = yield* diagramOps.createSnapshot(diagram.id, {
        preserved: true,
      });

      yield* diagramOps.updateDiagramHead(diagram.id, scene2);

      const updated = yield* diagramOps.restoreSnapshotToHead(
        diagram.id,
        snapshot.id
      );

      expect(updated.headScene).toEqual(scene1);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("bumps diagram updatedAt on restore", () =>
    Effect.gen(function* () {
      const diagramOps = yield* DiagramOperationsService;
      const diagram = yield* diagramOps.createDiagram();

      yield* diagramOps.updateDiagramHead(diagram.id, scene1);
      const snapshot = yield* diagramOps.createSnapshot(diagram.id, {
        preserved: true,
      });

      yield* Effect.promise(() => new Promise((r) => setTimeout(r, 50)));
      const updated = yield* diagramOps.restoreSnapshotToHead(
        diagram.id,
        snapshot.id
      );

      expect(updated.updatedAt.getTime()).toBeGreaterThan(
        diagram.updatedAt.getTime()
      );
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("fails with NotFoundError for non-existent snapshot", () =>
    Effect.gen(function* () {
      const diagramOps = yield* DiagramOperationsService;
      const diagram = yield* diagramOps.createDiagram();

      const result = yield* diagramOps
        .restoreSnapshotToHead(diagram.id, "nonexistent-snapshot-id")
        .pipe(Effect.flip);
      expect(result._tag).toBe("NotFoundError");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "fails with NotFoundError when snapshot belongs to a different diagram",
    () =>
      Effect.gen(function* () {
        const diagramOps = yield* DiagramOperationsService;
        const d1 = yield* diagramOps.createDiagram();
        const d2 = yield* diagramOps.createDiagram();

        yield* diagramOps.updateDiagramHead(d1.id, scene1);
        const snapshot = yield* diagramOps.createSnapshot(d1.id, {
          preserved: true,
        });

        const result = yield* diagramOps
          .restoreSnapshotToHead(d2.id, snapshot.id)
          .pipe(Effect.flip);
        expect(result._tag).toBe("NotFoundError");
      }).pipe(Effect.provide(testLayer))
  );
});

describe("restoreToHead", () => {
  it.effect(
    "preserves a head the restoring tab never saw before replacing it",
    () =>
      Effect.gen(function* () {
        const diagramOps = yield* DiagramOperationsService;
        const diagram = yield* diagramOps.createDiagram();

        // The tab sees scene1, held by a Preserved Snapshot.
        yield* diagramOps.updateDiagramHead(diagram.id, scene1);
        const seen = yield* diagramOps.createSnapshot(diagram.id, {
          preserved: true,
        });
        // Another tab (or the CLI) moves the head to scene2, held nowhere.
        yield* diagramOps.updateDiagramHead(diagram.id, scene2);

        const restored = yield* diagramOps.restoreToHead(diagram.id, seen.id, {
          expectedHeadHash: hashScene(scene1),
        });

        expect(restored.headScene).toEqual(scene1);
        const snapshots = yield* diagramOps.listSnapshots(diagram.id);
        const kept = snapshots.find((s) => s.contentHash === hashScene(scene2));
        expect(kept?.preserved).toBe(true);
      }).pipe(Effect.provide(testLayer))
  );
});

describe("updateClipDiagramPin", () => {
  const scene = {
    store: { "shape:abc": { id: "abc", x: 10 } },
    schema: { schemaVersion: 2 },
  };

  const createVideoWithClip = Effect.gen(function* () {
    const videoOps = yield* VideoOperationsService;
    const clipOps = yield* ClipOperationsService;
    const video = yield* videoOps.createStandaloneVideo({
      title: "test-video.mp4",
      format: "landscape",
    });
    const clips = yield* clipOps.appendClips({
      videoId: video.id,
      insertionPoint: { type: "start" },
      clips: [{ inputVideo: "test.mp4", startTime: 0, endTime: 10 }],
    });
    return { video, clip: clips[0]! };
  });

  it.effect("pins a snapshot to a clip", () =>
    Effect.gen(function* () {
      const diagramOps = yield* DiagramOperationsService;
      const { clip } = yield* createVideoWithClip;
      const diagram = yield* diagramOps.createDiagram();
      yield* diagramOps.updateDiagramHead(diagram.id, scene);
      const snapshot = yield* diagramOps.createSnapshot(diagram.id, {});

      const updated = yield* diagramOps.updateClipDiagramPin(
        clip.id,
        snapshot.id
      );

      expect(updated.diagramSnapshotId).toBe(snapshot.id);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("unpins a snapshot from a clip by setting null", () =>
    Effect.gen(function* () {
      const diagramOps = yield* DiagramOperationsService;
      const clipOps = yield* ClipOperationsService;
      const { clip } = yield* createVideoWithClip;
      const diagram = yield* diagramOps.createDiagram();
      yield* diagramOps.updateDiagramHead(diagram.id, scene);
      const snapshot = yield* diagramOps.createSnapshotForClip(
        diagram.id,
        clip.id
      );

      expect(snapshot.id).toEqual(expect.any(String));
      const pinned = yield* clipOps.getClipById(clip.id);
      expect(pinned.diagramSnapshotId).toBe(snapshot.id);

      const updated = yield* diagramOps.updateClipDiagramPin(clip.id, null);

      expect(updated.diagramSnapshotId).toBeNull();
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("fails with NotFoundError for non-existent clip", () =>
    Effect.gen(function* () {
      const diagramOps = yield* DiagramOperationsService;
      const result = yield* diagramOps
        .updateClipDiagramPin("nonexistent-id", null)
        .pipe(Effect.flip);
      expect(result._tag).toBe("NotFoundError");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "rejects non-existent snapshot ID with a DB error (FK constraint)",
    () =>
      Effect.gen(function* () {
        const diagramOps = yield* DiagramOperationsService;
        const { clip } = yield* createVideoWithClip;

        const result = yield* diagramOps
          .updateClipDiagramPin(clip.id, "nonexistent-snapshot-id")
          .pipe(Effect.flip);
        expect(result._tag).toBe("UnknownDBServiceError");
      }).pipe(Effect.provide(testLayer))
  );
});

describe("createSnapshotForClip", () => {
  const scene = {
    store: { "shape:abc": { id: "abc", x: 10 } },
    schema: { schemaVersion: 2 },
  };

  const createVideoWithClipForSnap = Effect.gen(function* () {
    const videoOps = yield* VideoOperationsService;
    const clipOps = yield* ClipOperationsService;
    const video = yield* videoOps.createStandaloneVideo({
      title: "test-video.mp4",
      format: "landscape",
    });
    const clips = yield* clipOps.appendClips({
      videoId: video.id,
      insertionPoint: { type: "start" },
      clips: [{ inputVideo: "test.mp4", startTime: 0, endTime: 10 }],
    });
    return { video, clip: clips[0]! };
  });

  it.effect("inserts a snapshot row and pins the clip", () =>
    Effect.gen(function* () {
      const diagramOps = yield* DiagramOperationsService;
      const clipOps = yield* ClipOperationsService;
      const { clip } = yield* createVideoWithClipForSnap;
      const diagram = yield* diagramOps.createDiagram();
      yield* diagramOps.updateDiagramHead(diagram.id, scene);

      const snapshot = yield* diagramOps.createSnapshotForClip(
        diagram.id,
        clip.id
      );

      expect(snapshot.id).toEqual(expect.any(String));
      expect(snapshot.diagramId).toBe(diagram.id);
      expect(snapshot.scene).toEqual(scene);
      expect(snapshot.preserved).toBe(false);

      const pinnedClip = yield* clipOps.getClipById(clip.id);
      expect(pinnedClip.diagramSnapshotId).toBe(snapshot.id);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "deduplicates — reuses existing snapshot and re-pins the clip",
    () =>
      Effect.gen(function* () {
        const diagramOps = yield* DiagramOperationsService;
        const clipOps = yield* ClipOperationsService;
        const diagram = yield* diagramOps.createDiagram();
        yield* diagramOps.updateDiagramHead(diagram.id, scene);

        const { clip: clip1 } = yield* createVideoWithClipForSnap;
        const snap1 = yield* diagramOps.createSnapshotForClip(
          diagram.id,
          clip1.id
        );

        const { clip: clip2 } = yield* createVideoWithClipForSnap;
        const snap2 = yield* diagramOps.createSnapshotForClip(
          diagram.id,
          clip2.id
        );

        expect(snap2.id).toBe(snap1.id);

        const pinnedClip2 = yield* clipOps.getClipById(clip2.id);
        expect(pinnedClip2.diagramSnapshotId).toBe(snap1.id);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("does not flip preserved:true to false on dedup auto-pin", () =>
    Effect.gen(function* () {
      const diagramOps = yield* DiagramOperationsService;
      const clipOps = yield* ClipOperationsService;
      const diagram = yield* diagramOps.createDiagram();
      yield* diagramOps.updateDiagramHead(diagram.id, scene);

      yield* diagramOps.createSnapshot(diagram.id, { preserved: true });

      const { clip } = yield* createVideoWithClipForSnap;
      const snapshot = yield* diagramOps.createSnapshotForClip(
        diagram.id,
        clip.id
      );

      expect(snapshot.preserved).toBe(true);

      const pinnedClip = yield* clipOps.getClipById(clip.id);
      expect(pinnedClip.diagramSnapshotId).toBe(snapshot.id);
    }).pipe(Effect.provide(testLayer))
  );
});
