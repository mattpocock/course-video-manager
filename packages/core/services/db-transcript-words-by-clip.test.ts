import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { ClipOperationsService } from "./db-clip-operations.server.js";
import { VideoOperationsService } from "./db-video-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
let testLayer: Layer.Layer<
  ClipOperationsService | VideoOperationsService | ActingUser
>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = Layer.mergeAll(
    ActingUser.test,
    ClipOperationsService.Default,
    VideoOperationsService.Default
  ).pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

describe("listTranscriptWordsByClipId", () => {
  it.effect(
    "gives each asked-for Clip its words in spoken order, and no other Clip's",
    () =>
      Effect.gen(function* () {
        const videoOps = yield* VideoOperationsService;
        const clipOps = yield* ClipOperationsService;
        const video = yield* videoOps.createStandaloneVideo({
          title: "video",
          format: "landscape",
        });
        const appended = yield* clipOps.appendClips({
          videoId: video.id,
          insertionPoint: { type: "start" },
          clips: [
            { inputVideo: "take.mp4", startTime: 0, endTime: 5 },
            { inputVideo: "take.mp4", startTime: 5, endTime: 10 },
            { inputVideo: "take.mp4", startTime: 10, endTime: 15 },
          ],
        });
        const [a, b, c] = appended.map((clip) => clip.id);
        if (a === undefined || b === undefined || c === undefined) {
          throw new Error("expected three Clips");
        }
        yield* clipOps.replaceTranscriptWords(a, [
          { start: 2, end: 2.4, text: "second" },
          { start: 0.5, end: 1, text: "first" },
        ]);
        yield* clipOps.replaceTranscriptWords(c, [
          { start: 1, end: 2, text: "unasked" },
        ]);

        const words = yield* clipOps.listTranscriptWordsByClipId([a, b]);

        expect(words).toEqual({
          [a]: [
            { start: 0.5, end: 1, text: "first" },
            { start: 2, end: 2.4, text: "second" },
          ],
        });
        expect(yield* clipOps.listTranscriptWordsByClipId([])).toEqual({});
      }).pipe(Effect.provide(testLayer))
  );
});
