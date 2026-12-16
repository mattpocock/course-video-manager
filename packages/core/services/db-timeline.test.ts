import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { ClipOperationsService } from "./db-clip-operations.server.js";
import { VideoOperationsService } from "./db-video-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { readTimeline } from "./db-timeline.server.js";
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

const defined = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error("missing test row");
  return value;
};

const take = (startTime: number) => ({
  inputVideo: "take.mp4",
  startTime,
  endTime: startTime + 1,
});

describe("readTimeline", () => {
  it.effect(
    "returns a Video's active Clips and Chapters, typed, in timeline order",
    () =>
      Effect.gen(function* () {
        const videoOps = yield* VideoOperationsService;
        const clipOps = yield* ClipOperationsService;
        const video = yield* videoOps.createStandaloneVideo({
          title: "v",
          format: "landscape",
        });
        const other = yield* videoOps.createStandaloneVideo({
          title: "o",
          format: "landscape",
        });
        const [first, gone, last] = (yield* clipOps.appendClips({
          videoId: video.id,
          insertionPoint: { type: "start" },
          clips: [take(0), take(1), take(2)],
        })).map((clip) => clip.id);
        yield* clipOps.appendClips({
          videoId: other.id,
          insertionPoint: { type: "start" },
          clips: [take(9)],
        });
        yield* clipOps.createChapterAtPosition(
          video.id,
          "Setup",
          "after",
          defined(first),
          "clip"
        );
        const archived = yield* clipOps.createChapterAtPosition(
          video.id,
          "Gone",
          "before",
          defined(last),
          "clip"
        );
        yield* clipOps.createChapterAtPosition(
          other.id,
          "Elsewhere",
          "before",
          defined((yield* clipOps.listTimelineOrder(other.id))[0]).id,
          "clip"
        );
        yield* clipOps.archiveClip(defined(gone));
        yield* clipOps.archiveChapter(archived.id);

        const items = yield* readTimeline(testDb, video.id);

        expect(
          items.map((item) =>
            item.type === "clip"
              ? ["clip", item.data.id]
              : item.type === "chapter"
                ? ["chapter", item.data.name]
                : ["clipMockup", item.data.line]
          )
        ).toEqual([
          ["clip", defined(first)],
          ["chapter", "Setup"],
          ["clip", defined(last)],
        ]);
      }).pipe(Effect.provide(testLayer))
  );
});
