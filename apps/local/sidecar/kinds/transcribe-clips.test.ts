import nodeFs from "node:fs";
import os from "node:os";
import nodePath from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Data, Effect, Layer } from "effect";
import { NodeContext } from "@effect/platform-node";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { JobOperationsService } from "@cvm/core/services/db-job-operations.server";
import * as schema from "@cvm/core/db/schema";
import { WhisperTranscriptionService } from "@/services/whisper-transcription-service";
import {
  type SidecarContext,
  SidecarContextTest,
} from "@/services/sidecar-context";
import { seedDraft } from "@/test-utils/autofill-service-test-setup";
import type { JobContext } from "../job-kind";
import {
  CLIP_TRANSCRIPTION_EVENTS,
  transcribeClipsJobKind,
} from "./transcribe-clips";
import { ActingUser } from "@cvm/core/services/acting-user";

let testDb: TestDb;
let clipOpsLayer: Layer.Layer<
  ClipOperationsService | JobOperationsService | ActingUser
>;
let videoId: string;

/**
 * The Clips' names are root-relative Footage on this temp Storage Root, where
 * `seedClips` puts a file for each; Whisper is told the file on disk.
 */
let storageRoot: string;

beforeAll(async () => {
  storageRoot = nodeFs.mkdtempSync(
    nodePath.join(os.tmpdir(), "transcribe-clips-root-")
  );
  process.env.STORAGE_ROOTS = storageRoot;
  const result = await createTestDb();
  testDb = result.testDb;
  clipOpsLayer = Layer.mergeAll(
    ActingUser.test,
    ClipOperationsService.Default,
    JobOperationsService.Default
  ).pipe(Layer.provide(Layer.succeed(DrizzleService, testDb as never)));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  const seeded = await seedDraft(testDb, [{ path: "01-intro", videos: [{}] }]);
  videoId = Object.values(seeded.videoIds)[0]!;
});

class FakeWhisperError extends Data.TaggedError("FakeWhisperError")<{
  message: string;
}> {}

/** Whisper, faked: one word per Clip, and a refusal for `bad.mp4`. */
const fakeWhisper = Layer.succeed(WhisperTranscriptionService, {
  transcribeClips: (
    clips: ReadonlyArray<{ id: string; inputVideo: string }>
  ) =>
    nodePath.basename(clips[0]!.inputVideo) === "bad.mp4"
      ? Effect.fail(
          new FakeWhisperError({ message: "Whisper API call failed: 500" })
        )
      : Effect.succeed(
          clips.map((clip) => ({
            id: clip.id,
            words: [
              {
                start: 0,
                end: 1,
                text: `word-of-${nodePath.basename(clip.inputVideo)}`,
              },
            ],
            segments: [
              {
                start: 0,
                end: 1,
                text: `said ${nodePath.basename(clip.inputVideo)}`,
              },
            ],
          }))
        ),
} as unknown as WhisperTranscriptionService);

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    | ClipOperationsService
    | JobOperationsService
    | WhisperTranscriptionService
    | NodeContext.NodeContext
    | SidecarContext
  >
) =>
  effect.pipe(
    Effect.provide(
      Layer.mergeAll(
        ActingUser.test,
        clipOpsLayer,
        fakeWhisper,
        NodeContext.layer,
        SidecarContextTest
      )
    ),
    Effect.runPromise
  );

/** Fresh recordings, still `queued`, one per name. */
const seedClips = async (...inputVideos: string[]) => {
  for (const name of inputVideos) {
    nodeFs.writeFileSync(nodePath.join(storageRoot, name), "");
  }
  const rows = await testDb
    .insert(schema.clips)
    .values(
      inputVideos.map((videoFilename, i) => ({
        videoId,
        videoFilename,
        sourceStartTime: i * 10,
        sourceEndTime: i * 10 + 5,
        order: `a${i}`,
        text: "",
        transcriptionStatus: "queued" as const,
      }))
    )
    .returning();
  return rows.map((row) => row.id);
};

const readClip = (id: string) =>
  testDb.query.clips.findFirst({
    where: (table, { eq }) => eq(table.id, id),
    with: { transcriptWords: true },
  });

const recordingContext = () => {
  const events: { type: string; data: Record<string, unknown> }[] = [];
  const ctx: JobContext = {
    jobId: "job-1",
    attempt: 1,
    maxAttempts: 1,
    enqueue: () => Effect.die("this kind starts no other Job"),
    emit: (type, data) =>
      Effect.sync(() => {
        events.push({ type, data });
      }),
  };
  return { ctx, events };
};

describe("the transcribe-clips Job kind", () => {
  it("stores each Clip's text and Transcript Words, and reports each Clip", async () => {
    const [a, b] = await seedClips("a.mp4", "b.mp4");
    const { ctx, events } = recordingContext();

    await run(
      transcribeClipsJobKind
        .runRaw({ clipIds: [a, b] }, ctx)
        .pipe(Effect.provide(ActingUser.test))
    );

    for (const [id, name] of [
      [a!, "a.mp4"],
      [b!, "b.mp4"],
    ] as const) {
      const clip = await readClip(id);
      expect(clip).toMatchObject({
        transcriptionStatus: "done",
        text: `said ${name}`,
      });
      expect(clip!.transcribedAt).toBeInstanceOf(Date);
      expect(clip!.transcriptWords.map((w) => w.text)).toEqual([
        `word-of-${name}`,
      ]);
    }
    // First the Clips it took on, so a tab can fail them if the Job dies.
    expect(events[0]).toEqual({
      type: CLIP_TRANSCRIPTION_EVENTS.clipsStarted,
      data: { clipIds: [a, b] },
    });
    expect(
      events
        .filter((e) => e.type === CLIP_TRANSCRIPTION_EVENTS.clipSettled)
        .sort((x, y) => String(x.data.id).localeCompare(String(y.data.id)))
    ).toEqual(
      [
        {
          type: CLIP_TRANSCRIPTION_EVENTS.clipSettled,
          data: {
            id: a,
            transcriptionStatus: "done",
            text: "said a.mp4",
            hasTranscriptWords: true,
          },
        },
        {
          type: CLIP_TRANSCRIPTION_EVENTS.clipSettled,
          data: {
            id: b,
            transcriptionStatus: "done",
            text: "said b.mp4",
            hasTranscriptWords: true,
          },
        },
      ].sort((x, y) => String(x.data.id).localeCompare(String(y.data.id)))
    );
  });

  it("marks only the Clip Whisper refused as failed; the Job still succeeds", async () => {
    const [good, bad] = await seedClips("good.mp4", "bad.mp4");
    const { ctx, events } = recordingContext();

    await run(
      transcribeClipsJobKind
        .runRaw({ clipIds: [good, bad] }, ctx)
        .pipe(Effect.provide(ActingUser.test))
    );

    expect(await readClip(good!)).toMatchObject({
      transcriptionStatus: "done",
    });
    expect(await readClip(bad!)).toMatchObject({
      transcriptionStatus: "failed",
    });
    expect(events).toContainEqual({
      type: CLIP_TRANSCRIPTION_EVENTS.clipSettled,
      data: { id: bad, transcriptionStatus: "failed" },
    });
  });

  it("refuses a request that names no Clip", async () => {
    const error = await Effect.runPromise(
      transcribeClipsJobKind.decodeParams({ clipIds: [] }).pipe(Effect.flip)
    );
    expect(error._tag).toBe("ParseError");
  });
});
