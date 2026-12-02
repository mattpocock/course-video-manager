import { execFileSync } from "node:child_process";
import nodeFs from "node:fs";
import os from "node:os";
import nodePath from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Effect, Layer } from "effect";
import { NodeContext } from "@effect/platform-node";
import { WhisperTranscriptionService } from "@/services/whisper-transcription-service";
import { LocalWhisperEngine } from "@/services/local-whisper-engine";
import { GpuGate } from "@/services/gpu-gate";
import { SidecarContextTest } from "@/services/sidecar-context";
import { FFmpegCommandsService } from "@/services/ffmpeg-commands";
import { findSilenceInVideo } from "@/services/silence-detection";
import { planChunkBoundaries } from "@/services/footage-chunking";
import { readFootageTranscript } from "@/services/footage-cache";
import { FOOTAGE_TRANSCRIPTION_EVENTS } from "@/features/jobs/transcribe-footage-job";
import type { JobContext } from "../job-kind";
import { transcribeFootageJobKind } from "./transcribe-footage";

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const durationOf = (file: string) =>
  Number(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      file,
    ])
      .toString()
      .trim()
  );

const threeSecondTone = ["-f", "lavfi", "-i", "sine=f=440:d=3"];
const toneAt3to8And11to16And19to24Of27Seconds = [
  "-f",
  "lavfi",
  "-i",
  "aevalsrc=0.5*sin(2*PI*440*t)*(between(t\\,3\\,8)+between(t\\,11\\,16)+between(t\\,19\\,24)):s=48000:d=27",
];

describe.skipIf(!hasFfmpeg)(
  "the transcribe-footage Job on an audio-only file outside every Storage Root (real ffmpeg, Local Whisper faked)",
  () => {
    let dir: string;
    const audioLengthsWhisperHeard: number[] = [];

    const ffmpeg = (out: string, ...args: string[]) =>
      execFileSync("nice", [
        "-n",
        "19",
        "ffmpeg",
        "-hide_banner",
        "-v",
        "error",
        "-y",
        ...args,
        nodePath.join(dir, out),
      ]);

    beforeAll(() => {
      dir = nodeFs.mkdtempSync(
        nodePath.join(os.tmpdir(), "cvm-audio-only-footage-")
      );
      ffmpeg("talk.m4a", ...threeSecondTone, "-c:a", "aac");
      ffmpeg("talk.opus", ...threeSecondTone, "-c:a", "libopus");
      ffmpeg("talk.webm", ...threeSecondTone, "-c:a", "libopus");
      ffmpeg(
        "split.opus",
        ...toneAt3to8And11to16And19to24Of27Seconds,
        "-c:a",
        "libopus"
      );
    });

    afterAll(() => {
      nodeFs.rmSync(dir, { recursive: true, force: true });
    });

    const whisper = Layer.succeed(LocalWhisperEngine, {
      keepWarm: () => Effect.void,
      transcribe: (audioPath: string) =>
        Effect.sync(() => {
          audioLengthsWhisperHeard.push(durationOf(audioPath));
          return {
            words: [{ start: 0.5, end: 1, text: "hello" }],
            segments: [{ start: 0.5, end: 1, text: " hello" }],
          };
        }),
    });

    const run = (path: string) => {
      const events: { type: string; data: Record<string, unknown> }[] = [];
      const ctx: JobContext = {
        jobId: "job-1",
        attempt: 1,
        maxAttempts: 1,
        enqueue: () => Effect.die("this kind starts no other Job"),
        emit: (type, data) =>
          Effect.sync(() => void events.push({ type, data })),
      };
      return Effect.runPromise(
        transcribeFootageJobKind.runRaw({ path }, ctx).pipe(
          Effect.zipRight(readFootageTranscript(path)),
          Effect.map((transcript) => ({ transcript, events })),
          Effect.provide(
            WhisperTranscriptionService.Default.pipe(
              Layer.provideMerge(
                Layer.mergeAll(
                  whisper,
                  NodeContext.layer,
                  SidecarContextTest,
                  Layer.succeed(GpuGate, { run: (work) => work })
                )
              )
            )
          )
        )
      );
    };

    it.each(["talk.m4a", "talk.opus", "talk.webm"])(
      "transcribes the whole of %s in one pass and writes its transcript beside it",
      async (name) => {
        const file = nodePath.join(dir, name);
        audioLengthsWhisperHeard.length = 0;

        const { transcript, events } = await run(file);

        expect(audioLengthsWhisperHeard).toHaveLength(1);
        expect(audioLengthsWhisperHeard[0]).toBeCloseTo(3, 0);
        expect(nodeFs.existsSync(`${file}.transcript.json`)).toBe(true);
        expect(transcript?.words).toEqual([
          { start: 0.5, end: 1, text: "hello" },
        ]);
        expect(events.at(-1)).toMatchObject({
          type: FOOTAGE_TRANSCRIPTION_EVENTS.transcribed,
          data: {
            path: file,
            sidecar: `${file}.transcript.json`,
            sourceHash: transcript?.sourceHash,
            words: 1,
          },
        });
      },
      30_000
    );

    it("cuts a silence-split file's chunks in its silences, not mid-tone", async () => {
      const file = nodePath.join(dir, "split.opus");
      const durationSeconds = durationOf(file);
      const { clips } = await Effect.runPromise(
        Effect.flatMap(FFmpegCommandsService, (ffmpeg) =>
          findSilenceInVideo(ffmpeg, file)
        ).pipe(
          Effect.provide(
            Layer.mergeAll(FFmpegCommandsService.Default, NodeContext.layer)
          )
        )
      );

      const boundaries = planChunkBoundaries({
        durationSeconds,
        silencePoints: clips.map((clip) => clip.endTime),
        targetChunkSeconds: 6,
      });

      const silences = [
        [8, 11],
        [16, 19],
        [24, durationSeconds],
      ] as const;
      const silenceEachCutFallsIn = boundaries
        .slice(0, -1)
        .map((b) =>
          silences.findIndex(([from, to]) => b.end >= from && b.end < to)
        );
      expect(silenceEachCutFallsIn).toEqual([0, 1, 2]);
      expect(boundaries.at(-1)?.end).toBe(durationSeconds);
    }, 30_000);
  }
);
