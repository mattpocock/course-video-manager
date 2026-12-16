import { describe, it, expect } from "vitest";
import { Effect, Layer } from "effect";
import { NodeContext } from "@effect/platform-node";
import type { FFmpegCommandsService } from "./ffmpeg-commands";
import { findSilenceInVideo } from "./silence-detection";
import { DrizzleService } from "@/services/drizzle-service.server";
import { JobOperationsService } from "@cvm/core/services/db-job-operations.server";
import { placeSpeechAsClips } from "./clip-service-handler";
import {
  setupClipServiceTests,
  clipService,
  testDb,
  start,
} from "./clip-service-test-setup";
import { ActingUser } from "@cvm/core/services/acting-user";

setupClipServiceTests();

const MIC = "/mnt/d/recordings/session-1/mic.mkv";

const place = (input: Parameters<typeof placeSpeechAsClips>[1]) =>
  Effect.runPromise(
    placeSpeechAsClips(testDb as never, input).pipe(
      Effect.provide(
        JobOperationsService.Default.pipe(
          Layer.provide(Layer.succeed(DrizzleService, testDb as never))
        )
      ),
      Effect.provide(ActingUser.test)
    )
  );

const readJob = (jobId: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const ops = yield* JobOperationsService;
      return yield* ops.getJob(jobId);
    }).pipe(
      Effect.provide(
        JobOperationsService.Default.pipe(
          Layer.provide(Layer.succeed(DrizzleService, testDb as never))
        )
      )
    )
  );

const clipBounds = async (videoId: string) =>
  (await clipService.getTimeline(videoId)).flatMap((item) =>
    item.type === "clip"
      ? [
          {
            videoFilename: item.data.videoFilename,
            sourceStartTime: item.data.sourceStartTime,
            sourceEndTime: item.data.sourceEndTime,
          },
        ]
      : []
  );

describe("placeSpeechAsClips", () => {
  it("saves each speech segment as a Clip on the Footage file, padded at the end", async () => {
    const video = await clipService.createVideo("speech");

    await place({
      videoId: video.id,
      footagePath: MIC,
      insertionPoint: { type: "start" },
      recordingSession: null,
      fps: 60,
      speech: [
        { startTime: 2, endTime: 5 },
        { startTime: 7.5, endTime: 12.25 },
      ],
    });

    expect(await clipBounds(video.id)).toEqual([
      { videoFilename: MIC, sourceStartTime: 2, sourceEndTime: 5.08 },
      { videoFilename: MIC, sourceStartTime: 7.5, sourceEndTime: 12.33 },
    ]);
  });

  it("drops speech shorter than the minimum Clip length", async () => {
    const video = await clipService.createVideo("speech");

    const result = await place({
      videoId: video.id,
      footagePath: MIC,
      insertionPoint: { type: "start" },
      recordingSession: null,
      fps: 60,
      speech: [
        { startTime: 1, endTime: 1.6 },
        { startTime: 3, endTime: 4.5 },
      ],
    });

    expect(await clipBounds(video.id)).toEqual([
      { videoFilename: MIC, sourceStartTime: 3, sourceEndTime: 4.58 },
    ]);
    expect(result.clips).toHaveLength(1);
  });

  it("places the Clips at the editor's insertion point", async () => {
    const video = await clipService.createVideo("speech");
    const [first] = await clipService.appendClips({
      videoId: video.id,
      insertionPoint: start,
      items: [],
      clips: [
        { inputVideo: "first.mp4", startTime: 0, endTime: 1 },
        { inputVideo: "last.mp4", startTime: 0, endTime: 1 },
      ],
    });

    await place({
      videoId: video.id,
      footagePath: MIC,
      insertionPoint: { type: "after-clip", databaseClipId: first!.id },
      recordingSession: null,
      fps: 60,
      speech: [{ startTime: 10, endTime: 12 }],
    });

    expect((await clipBounds(video.id)).map((c) => c.videoFilename)).toEqual([
      "first.mp4",
      MIC,
      "last.mp4",
    ]);
  });

  // #2163: a Stream Deck delete archived the Clip the app server was about
  // to save after. The save must still land, where that Clip stood.
  it("places the Clips where an archived Clip stood, when the insertion point names it", async () => {
    const video = await clipService.createVideo("speech");
    const [, deleted] = await clipService.appendClips({
      videoId: video.id,
      insertionPoint: start,
      items: [],
      clips: [
        { inputVideo: "first.mp4", startTime: 0, endTime: 1 },
        { inputVideo: "deleted.mp4", startTime: 0, endTime: 1 },
        { inputVideo: "last.mp4", startTime: 0, endTime: 1 },
      ],
    });
    await clipService.archiveClips([deleted!.id]);

    await place({
      videoId: video.id,
      footagePath: MIC,
      insertionPoint: { type: "after-clip", databaseClipId: deleted!.id },
      recordingSession: null,
      fps: 60,
      speech: [{ startTime: 10, endTime: 12 }],
    });

    expect((await clipBounds(video.id)).map((c) => c.videoFilename)).toEqual([
      "first.mp4",
      MIC,
      "last.mp4",
    ]);
    // Restored, the deleted Clip is back where it was: before what followed it.
    await clipService.unarchiveClips([deleted!.id]);
    expect((await clipBounds(video.id)).map((c) => c.videoFilename)).toEqual([
      "first.mp4",
      "deleted.mp4",
      MIC,
      "last.mp4",
    ]);
  });

  it("places the Clips at the end when the insertion point names an item that is gone", async () => {
    const video = await clipService.createVideo("speech");
    await clipService.appendClips({
      videoId: video.id,
      insertionPoint: start,
      items: [],
      clips: [{ inputVideo: "first.mp4", startTime: 0, endTime: 1 }],
    });

    await place({
      videoId: video.id,
      footagePath: MIC,
      insertionPoint: {
        type: "after-clip",
        databaseClipId: "00000000-0000-0000-0000-000000000000",
      },
      recordingSession: null,
      fps: 60,
      speech: [{ startTime: 10, endTime: 12 }],
    });
    await place({
      videoId: video.id,
      footagePath: "/next.mkv",
      insertionPoint: {
        type: "after-chapter",
        chapterId: "00000000-0000-0000-0000-000000000000",
      },
      recordingSession: null,
      fps: 60,
      speech: [{ startTime: 10, endTime: 12 }],
    });

    expect((await clipBounds(video.id)).map((c) => c.videoFilename)).toEqual([
      "first.mp4",
      MIC,
      "/next.mkv",
    ]);
  });

  it("enqueues one transcribe-clips Job for the new Clips", async () => {
    const video = await clipService.createVideo("speech");

    const result = await place({
      videoId: video.id,
      footagePath: MIC,
      insertionPoint: { type: "start" },
      recordingSession: null,
      fps: 60,
      speech: [
        { startTime: 0, endTime: 2 },
        { startTime: 4, endTime: 6 },
      ],
    });

    const job = await readJob(result.transcriptionJobId!);
    expect(job).toMatchObject({
      kind: "transcribe-clips",
      status: "queued",
      subjectType: "video",
      subjectId: video.id,
      params: { clipIds: result.clips.map((c) => c.id) },
    });
    expect(
      (await clipService.getTimeline(video.id)).map(
        (item) => item.type === "clip" && item.data.transcriptionStatus
      )
    ).toEqual(["queued", "queued"]);
  });

  it("saves nothing and enqueues nothing when no speech is long enough", async () => {
    const video = await clipService.createVideo("speech");

    const result = await place({
      videoId: video.id,
      footagePath: MIC,
      insertionPoint: { type: "start" },
      recordingSession: null,
      fps: 60,
      speech: [{ startTime: 0, endTime: 0.5 }],
    });

    expect(result).toEqual({ clips: [], transcriptionJobId: null });
    expect(await clipService.getTimeline(video.id)).toEqual([]);
  });

  it("bounds speech exactly as the OBS path does", async () => {
    // At 30 fps the bounds snap to frames: 10.01 s is frame 300, 10.00 s.
    const obsOutput = [
      "[silencedetect @ 0x1] silence_start: 0",
      "[silencedetect @ 0x1] silence_end: 10.01 | silence_duration: 10.01",
      "[silencedetect @ 0x1] silence_start: 12",
      "[silencedetect @ 0x1] silence_end: 13 | silence_duration: 1",
    ].join("\n");
    const { clips: obsClips } = await Effect.runPromise(
      findSilenceInVideo(
        {
          getFPS: () => Effect.succeed(30),
          detectSilence: () => Effect.succeed(obsOutput),
        } as unknown as FFmpegCommandsService,
        MIC
      ).pipe(Effect.provide(NodeContext.layer))
    );
    const video = await clipService.createVideo("speech");

    await place({
      videoId: video.id,
      footagePath: MIC,
      insertionPoint: { type: "start" },
      recordingSession: null,
      fps: 30,
      speech: [{ startTime: 10.01, endTime: 12 }],
    });

    expect(await clipBounds(video.id)).toEqual(
      obsClips.map((c) => ({
        videoFilename: MIC,
        sourceStartTime: c.startTime,
        sourceEndTime: c.endTime,
      }))
    );
    expect(obsClips).toEqual([
      { inputVideo: MIC, startTime: 10, endTime: 12.07 },
    ]);
  });
});
