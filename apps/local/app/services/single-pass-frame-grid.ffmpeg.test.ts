import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Array as Arr } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXPORT_FPS, exportFrameCount } from "@/packages/clip-source";
import { nowMs } from "@/packages/clock";
import { obsClipRow } from "@/test-utils/source-clip-rows";
import { buildClipConcatArgs } from "./clip-concat-args";
import {
  expectedExportDurationInSeconds,
  paddedClipDurationsInSeconds,
} from "./export-duration-check";
import { assertUnder } from "./assert-under";
import { LANDSCAPE_VIDEO_ENCODE_ARGS } from "./ffmpeg-error";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

const dir = path.join(
  os.tmpdir(),
  `single-pass-grid-${process.pid}-${nowMs()}`
);
const file = (name: string) => path.join(dir, name);

const encodedOnCpuNotNvenc = (args: string[]) => {
  const at = args.indexOf("h264_nvenc") - 1;
  return [
    ...args.slice(0, at),
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-fps_mode",
    "cfr",
    "-r",
    String(EXPORT_FPS),
    ...args.slice(at + LANDSCAPE_VIDEO_ENCODE_ARGS.length),
  ];
};

const probe = (out: string, stream: "v" | "a", entry: string) =>
  execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      stream,
      "-count_packets",
      "-show_entries",
      `stream=${entry}`,
      "-of",
      "csv=p=0",
      out,
    ],
    { encoding: "utf8" }
  ).trim();

const SLOW_REAL_FFMPEG_WORK_TIMEOUT_MS = 180_000;

describe.skipIf(!hasFfmpeg)(
  "an OBS-only Video's single pass, from ~30 fps variable-frame-rate Footage (#2807)",
  { timeout: SLOW_REAL_FFMPEG_WORK_TIMEOUT_MS },
  () => {
    beforeAll(() => {
      fs.mkdirSync(dir, { recursive: true });
      const thirtyFpsWithEverySeventhFrame11MsLate =
        "setpts='PTS+if(mod(N,7),0,0.011/TB)'";
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc=s=320x180:r=30:d=40",
        "-f",
        "lavfi",
        "-i",
        "sine=f=440:r=48000:d=40",
        "-vf",
        thirtyFpsWithEverySeventhFrame11MsLate,
        "-fps_mode",
        "vfr",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        file("obs.mkv"),
      ]);
    }, SLOW_REAL_FFMPEG_WORK_TIMEOUT_MS);

    afterAll(() =>
      fs.rmSync(assertUnder(os.tmpdir(), dir), { recursive: true, force: true })
    );

    it("is as long as its calculated length, to within a frame, over 30 Clips", () => {
      const rows = Array.from({ length: 30 }, (_, i) => ({
        ...obsClipRow(0),
        sourceStartTime: i * 1.2 + 0.013,
        sourceEndTime: i * 1.2 + 0.013 + 1.005,
      }));
      const durations = paddedClipDurationsInSeconds(rows);
      const calculated = expectedExportDurationInSeconds(durations);
      const out = file("out.mp4");
      const { args } = buildClipConcatArgs({
        clips: Arr.zip(rows, durations).map(([row, duration]) => ({
          inputVideo: file("obs.mkv"),
          startTime: row.sourceStartTime,
          ...duration,
        })),
        dimensions: { width: 320, height: 180 },
        outputFile: out,
      });
      execFileSync("ffmpeg", ["-v", "error", ...encodedOnCpuNotNvenc(args)]);

      const frames = Number(probe(out, "v", "nb_read_packets"));
      expect(
        Math.abs(frames - exportFrameCount(calculated))
      ).toBeLessThanOrEqual(1);
      const audioSeconds = Number(probe(out, "a", "duration"));
      expect(Math.abs(audioSeconds - calculated)).toBeLessThanOrEqual(
        1 / EXPORT_FPS
      );
    });
  }
);
