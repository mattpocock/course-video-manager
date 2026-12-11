import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NodeContext } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clipComposite, clipLayers, clipSource } from "@/packages/clip-source";
import { sceneFilterGraph } from "@/packages/scene-layout";
import { DEFAULT_MIC_EQ } from "@cvm/core/features/videos/recorder";
import { micEqFilters } from "@/packages/mic-eq";
import type { ClipLayerRow } from "@cvm/core/features/videos/clip-layer";
import {
  overlayTransform,
  overlayTransformProgressAt,
} from "@/features/videos/overlay-transform";
import { FFmpegEncodeService } from "./ffmpeg-encode-commands";
import type { RenderedOverlay } from "./overlay-compositing";
import { SidecarContextTest } from "./sidecar-context";
import {
  hasFfmpeg,
  lavfi,
  probe,
  pixel,
  exportClips,
  sessionRow,
  exportClip,
  flashes,
  beeps,
} from "@/test-utils/video-export-ffmpeg";
import { idleGpuGate } from "@/test-utils/idle-gpu-gate";
import { nowMs } from "@/packages/clock";

/**
 * The export pass over a Video of CVM-recorder Clips, with the real ffmpeg on
 * tiny synthetic stand-ins for a Recording Session (lavfi colours and a sine;
 * no device): a red 60 fps screen, a green 29.97 fps camera, a mono mic.
 * Skipped where there is no ffmpeg.
 */
describe.skipIf(!hasFfmpeg)("exporting a Video of CVM-recorder Clips", () => {
  const dir = path.join(
    os.tmpdir(),
    `composite-export-${process.pid}-${nowMs()}`
  );
  let commands: string[];
  let output: string;
  // The first Clip changes scene inside it; the second is all Camera.
  const clips = [sessionRow(dir, 0.5, 2), sessionRow(dir, 2.5, 3.5)].map(
    exportClip
  );

  beforeAll(async () => {
    fs.mkdirSync(dir, { recursive: true });
    const h264 = ["-c:v", "libx264", "-pix_fmt", "yuv420p"];
    lavfi(dir, "screen.mkv", "color=c=red:s=320x180:r=60:d=4", h264);
    lavfi(dir, "camera.mkv", "color=c=lime:s=384x216:r=30000/1001:d=4", h264);
    lavfi(dir, "mic.mkv", "sine=f=440:r=48000:d=4", [
      "-c:a",
      "aac",
      "-ac",
      "1",
    ]);

    const result = await exportClips(dir, clips);
    commands = result.commands;
    output = result.output;
  }, 120_000);

  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("draws each Clip's scene segments in a graph of its own, mic offset and EQ applied", () => {
    const segments = commands.filter(
      (c) => c.startsWith("[export:concat]") && c.includes("-filter_complex")
    );
    expect(segments).toHaveLength(2);
    segments.forEach((command, i) => {
      const clip = clips[i]!;
      expect(command).toContain(
        sceneFilterGraph({
          segments: clip.composite!.segments,
          inputStartSeconds: clip.startTime,
          output: "composite",
        })
      );
      // The mic is read 150 ms earlier than the picture, through OBS's EQ.
      expect(command).toContain(
        `-ss ${clip.startTime - 0.15} -t ${clip.duration} -i ${path.join(dir, "mic.mkv")}`
      );
      expect(command).toContain(micEqFilters(DEFAULT_MIC_EQ).join(","));
    });
    expect(clips[0]!.composite!.segments.map((s) => s.scene)).toEqual([
      "Code",
      "Camera",
    ]);

    const join = commands.filter((c) => c.includes("-f concat"));
    expect(join).toHaveLength(1);
    expect(join[0]).toContain("-c:v copy");
  });

  it("writes CFR 60 H.264 yuv420p with BT.709 tags and AAC 48 kHz", () => {
    const { streams, format } = probe(output);
    const video = streams.find((s) => s.codec_type === "video")!;
    const audio = streams.find((s) => s.codec_type === "audio")!;
    expect(video).toMatchObject({
      codec_name: "h264",
      pix_fmt: "yuv420p",
      r_frame_rate: "60/1",
      color_space: "bt709",
      color_primaries: "bt709",
      color_transfer: "bt709",
    });
    expect(audio).toMatchObject({ codec_name: "aac", sample_rate: "48000" });
    expect(Number(format.duration)).toBeCloseTo(2.5, 1);
  });

  it("shows the screen in the Code scene and the camera in the Camera scene", () => {
    const near = (rgb: number[], expected: number[]) =>
      rgb.every((v, i) => Math.abs(v - expected[i]!) <= 40);
    // 0.5 s in: Code, the screen fills the frame centre.
    expect(near(pixel(output, 0.5, 960, 540), [255, 0, 0])).toBe(true);
    // 1.2 s in (session 1.7 s): Camera, the camera fills it.
    expect(near(pixel(output, 1.2, 960, 540), [0, 255, 0])).toBe(true);
  });
});

/**
 * A Bullet Panel over a Clip with a Footage Layer (#2606): the composite
 * pass runs on the finished picture, so its Transform slides the Footage
 * Layer with the Scene Layer. The Clip is all Camera (lime) with a blue
 * Footage Layer over the frame's left quarter; the panel's own render is
 * transparent, so only the move shows. The editor's playback is checked
 * against this (`clipPlaybackStyles`).
 */
describe.skipIf(!hasFfmpeg)(
  "a Bullet Panel's Transform over a Clip with a Footage Layer",
  () => {
    const dir = path.join(
      os.tmpdir(),
      `composite-transform-${process.pid}-${nowMs()}`
    );
    const layer = (o: Partial<ClipLayerRow>): ClipLayerRow => ({
      position: 0,
      kind: "scene",
      footagePath: null,
      footageStart: null,
      sessionFile: null,
      volume: 1,
      spanAt: null,
      spanDuration: null,
      cropX: null,
      cropY: null,
      cropW: null,
      cropH: null,
      placeX: null,
      placeY: null,
      placeW: null,
      placeH: null,
      ...o,
    });
    const clip = exportClip({
      ...sessionRow(dir, 0.5, 3.5, [{ fileTime: 0, scene: "Camera" }]),
      layers: [
        layer({}),
        layer({
          position: 1,
          kind: "footage",
          footagePath: path.join(dir, "broll.mkv"),
          footageStart: 0,
          volume: 0,
          cropX: 0,
          cropY: 0,
          cropW: 1,
          cropH: 1,
          placeX: 0,
          placeY: 0,
          placeW: 480,
          placeH: 1080,
        }),
      ],
    });
    const panel = {
      startInSeconds: 0.5,
      endInSeconds: 2.5,
      kind: "bulletPanel",
      disableEnterAnimation: false,
      disableExitAnimation: false,
    };
    let output: string;

    beforeAll(async () => {
      fs.mkdirSync(dir, { recursive: true });
      const h264 = ["-c:v", "libx264", "-pix_fmt", "yuv420p"];
      lavfi(dir, "screen.mkv", "color=c=red:s=320x180:r=60:d=4", h264);
      lavfi(dir, "camera.mkv", "color=c=lime:s=384x216:r=60:d=4", h264);
      lavfi(dir, "broll.mkv", "color=c=blue:s=320x180:r=60:d=4", h264);
      lavfi(dir, "mic.mkv", "sine=f=440:r=48000:d=4", [
        "-c:a",
        "aac",
        "-ac",
        "1",
      ]);
      // The panel's content: fully transparent, so the probes see the move.
      lavfi(dir, "panel.mov", "color=c=black@0:s=64x64:r=60:d=2,format=rgba", [
        "-c:v",
        "png",
      ]);
      const exported = (await exportClips(dir, [clip])).output;
      const overlays: RenderedOverlay[] = [
        { ...panel, inputPath: path.join(dir, "panel.mov") },
      ];
      output = path.join(dir, "composited.mp4");
      await Effect.runPromise(
        Effect.gen(function* () {
          const encode = yield* FFmpegEncodeService;
          return yield* encode.compositeOverlaysAtOffsets(
            exported,
            overlays,
            output,
            { totalDurationSeconds: 3, onLog: () => {} }
          );
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              FFmpegEncodeService.Default.pipe(Layer.provide(idleGpuGate)),
              NodeContext.layer,
              SidecarContextTest
            )
          )
        )
      );
    }, 120_000);

    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    // By colour: the encode leaves lime at about (0, 213, 0).
    type Colour = (rgb: number[]) => boolean;
    const BLUE: Colour = ([r, g, b]) => b! > 200 && r! < 60 && g! < 60;
    const LIME: Colour = ([r, g, b]) => g! > 150 && r! < 60 && b! < 60;
    // The Transform's ground: #101011.
    const GROUND: Colour = (rgb) => rgb.every((v) => v < 40);
    const near = (rgb: number[], colour: Colour) => colour(rgb);
    // Just after a frame's start, so the probe decodes that frame.
    const frameTime = (frame: number) => frame / 60 + 0.004;

    it("draws the Footage Layer in its Placement before the panel", () => {
      expect(near(pixel(output, frameTime(12), 400, 540), BLUE)).toBe(true);
      expect(near(pixel(output, frameTime(12), 560, 540), LIME)).toBe(true);
    });

    it("slides the Footage Layer and the Scene Layer together mid-move", () => {
      // 24 frames into the panel's 0.8 s ease: partway across.
      const frame = 30 + 24;
      const progress = overlayTransformProgressAt(panel, frame / 60);
      const fullOffset = overlayTransform("bulletPanel")!.to.offsetX * 1920;
      expect(progress).toBeGreaterThan(0);
      expect(progress).toBeLessThan(1);
      const offset = Math.round((fullOffset * progress) / 2) * 2;
      const t = frameTime(frame);
      // The ground in the space the picture left, then the Footage Layer
      // moved by the offset, then the scene beside it, moved by the same.
      expect(near(pixel(output, t, offset - 16, 540), GROUND)).toBe(true);
      expect(near(pixel(output, t, offset + 16, 540), BLUE)).toBe(true);
      expect(near(pixel(output, t, offset + 480 - 16, 540), BLUE)).toBe(true);
      expect(near(pixel(output, t, offset + 480 + 16, 540), LIME)).toBe(true);
    });

    it("slides it by the Transform's whole offset once the move arrives", () => {
      const offset = Math.round(
        overlayTransform("bulletPanel")!.to.offsetX * 1920
      );
      const t = frameTime(100);
      expect(near(pixel(output, t, offset - 16, 540), GROUND)).toBe(true);
      expect(near(pixel(output, t, offset + 16, 540), BLUE)).toBe(true);
      expect(near(pixel(output, t, offset + 480 + 16, 540), LIME)).toBe(true);
    });
  }
);

/**
 * Clips of an odd length (1.8137 s, not a whole number of 60 fps frames),
 * each holding one screen flash at picture time 2k+0.5 and one mic beep at
 * mic time 2k+0.35 — the same instant, with the 150 ms mic offset. The mic is
 * PCM, so no AAC priming moves the beep.
 *
 * Only the joins before the last ~3 s are checked: the normalize pass's
 * loudnorm moves the sound in its final flush, on every export (the OBS
 * single pass too), which is not the join's doing.
 */
describe.skipIf(!hasFfmpeg)("joining CVM-recorder Clips", () => {
  const dir = path.join(
    os.tmpdir(),
    `composite-join-${process.pid}-${nowMs()}`
  );
  const CLIP = 1.8137;
  const FRAMES = 109; // 1.8137 s rounded up to whole frames
  const clips = [0, 1, 2, 3, 4, 5].map((k) =>
    exportClip(sessionRow(dir, 2 * k + 0.2, 2 * k + 0.2 + CLIP, []))
  );
  let output: string;

  beforeAll(async () => {
    fs.mkdirSync(dir, { recursive: true });
    const h264 = ["-c:v", "libx264", "-pix_fmt", "yuv420p"];
    lavfi(
      dir,
      "screen.mkv",
      "color=c=black:s=320x180:r=60:d=13,drawbox=c=white:t=fill:enable='between(mod(t\\,2)\\,0.499\\,0.509)'",
      h264
    );
    lavfi(dir, "camera.mkv", "color=c=lime:s=384x216:r=30000/1001:d=13", h264);
    lavfi(
      dir,
      "mic.mkv",
      "aevalsrc='if(between(mod(t\\,2)\\,0.35\\,0.40)\\,0.5*sin(2*PI*1000*t)\\,0)+0.003*sin(2*PI*200*t)':s=48000:d=13",
      ["-c:a", "pcm_s16le", "-ac", "1"]
    );
    output = (await exportClips(dir, clips)).output;
  }, 120_000);

  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("is true CFR 60: every frame exactly 1/60 s after the last", () => {
    const video = probe(output).streams.find((s) => s.codec_type === "video")!;
    expect(video).toMatchObject({
      r_frame_rate: "60/1",
      avg_frame_rate: "60/1",
      nb_frames: String(clips.length * FRAMES),
    });
    const times = execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "packet=pts_time",
        "-of",
        "csv=p=0",
        output,
      ],
      { encoding: "utf8" }
    )
      .trim()
      .split("\n")
      .map(Number)
      .sort((a, b) => a - b);
    times.forEach((t, i) => expect(t - times[0]!).toBeCloseTo(i / 60, 4));
  });

  it("keeps each beep on its flash across every join", () => {
    const allFlashes = flashes(output);
    expect(allFlashes).toHaveLength(clips.length);
    const flashTimes = allFlashes.slice(0, 4);
    const beepTimes = beeps(output).slice(0, 4);
    // Each Clip is a whole number of frames long, the flash 0.3 s into it.
    flashTimes.forEach((t, k) =>
      expect(t).toBeCloseTo((k * FRAMES) / 60 + 0.3, 3)
    );
    beepTimes.forEach((t, k) =>
      expect(Math.abs(t - flashTimes[k]!)).toBeLessThan(0.003)
    );
  });
});

/**
 * Imported Footage (#2534) beside CVM-recorder Clips: a single 30 fps file
 * with its own sound (a StreamYard export), cut as a plain Footage Clip
 * between 60 fps Recording Session Clips. Its flash and beep are at the same
 * instant, file time 2k+0.5; the export must keep them together and stay
 * true CFR 60. Checked before the last ~3 s, as above.
 */
describe.skipIf(!hasFfmpeg)(
  "a 30 fps Imported Footage Clip among CVM-recorder Clips",
  () => {
    const dir = path.join(os.tmpdir(), `import-join-${process.pid}-${nowMs()}`);
    const CLIP = 1.8137;
    const FRAMES = 109;
    const imported = (k: number) => {
      const start = 2 * k + 0.2;
      const source = clipSource({
        videoFilename: path.join(dir, "interview.mp4"),
        sourceStartTime: start,
        sourceEndTime: start + CLIP,
        recordingSessionId: null,
        sceneOverride: null,
        recordingSession: null,
      });
      return {
        inputVideo: path.join(dir, "interview.mp4"),
        startTime: start,
        duration: CLIP,
        pauseType: "none" as const,
        zoomType: "none",
        composite: clipComposite(source),
        layers: clipLayers(source),
      };
    };
    const clips = [
      exportClip(sessionRow(dir, 0.2, 0.2 + CLIP, [])),
      imported(1),
      exportClip(sessionRow(dir, 4.2, 4.2 + CLIP, [])),
      exportClip(sessionRow(dir, 6.2, 6.2 + CLIP, [])),
    ];
    let output: string;

    beforeAll(async () => {
      fs.mkdirSync(dir, { recursive: true });
      const h264 = ["-c:v", "libx264", "-pix_fmt", "yuv420p"];
      lavfi(
        dir,
        "screen.mkv",
        "color=c=black:s=320x180:r=60:d=9,drawbox=c=white:t=fill:enable='between(mod(t\\,2)\\,0.499\\,0.509)'",
        h264
      );
      lavfi(dir, "camera.mkv", "color=c=lime:s=384x216:r=30000/1001:d=9", h264);
      lavfi(
        dir,
        "mic.mkv",
        "aevalsrc='if(between(mod(t\\,2)\\,0.35\\,0.40)\\,0.5*sin(2*PI*1000*t)\\,0)+0.003*sin(2*PI*200*t)':s=48000:d=9",
        ["-c:a", "pcm_s16le", "-ac", "1"]
      );
      // One file, picture and sound: 30 fps, a flash one frame long at 2k+0.5
      // and a beep from the same instant.
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=320x180:r=30:d=9,drawbox=c=white:t=fill:enable='between(mod(t\\,2)\\,0.499\\,0.52)'",
        "-f",
        "lavfi",
        "-i",
        "aevalsrc='if(between(mod(t\\,2)\\,0.5\\,0.55)\\,0.5*sin(2*PI*1000*t)\\,0)+0.003*sin(2*PI*200*t)':s=48000:d=9",
        ...h264,
        "-c:a",
        "pcm_s16le",
        path.join(dir, "interview.mp4").replace(/mp4$/, "mkv"),
      ]);
      fs.renameSync(
        path.join(dir, "interview.mkv"),
        path.join(dir, "interview.mp4")
      );
      output = (await exportClips(dir, clips)).output;
    }, 120_000);

    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    it("is CFR 60 for every Clip's whole length, the 30 fps one too", () => {
      const { streams, format } = probe(output);
      const video = streams.find((s) => s.codec_type === "video")!;
      expect(video).toMatchObject({
        r_frame_rate: "60/1",
        avg_frame_rate: "60/1",
        nb_frames: String(clips.length * FRAMES),
      });
      expect(Number(format.duration)).toBeCloseTo(
        (clips.length * FRAMES) / 60,
        1
      );
    });

    it("keeps the imported Clip's beep on its flash, and the next Clip's too", () => {
      // A 30 fps frame is two 60 fps frames: each flash by its first frame.
      const flashTimes = flashes(output).filter(
        (t, i, all) => i === 0 || t - all[i - 1]! > 0.05
      );
      expect(flashTimes).toHaveLength(clips.length);
      const beepTimes = beeps(output).slice(0, 3);
      expect(beepTimes).toHaveLength(3);
      flashTimes
        .slice(0, 3)
        .forEach((t, k) => expect(t).toBeCloseTo((k * FRAMES) / 60 + 0.3, 1));
      // Within one 30 fps frame: the picture is sampled every 1/30 s there.
      beepTimes.forEach((t, k) =>
        expect(Math.abs(t - flashTimes[k]!)).toBeLessThan(1 / 30)
      );
    });
  }
);

/**
 * A part-filmed Video's one Export: a Clip, then two Clip Mockups, each held
 * for its segment with its voice from its onset and silence to its end — two
 * stills of different sizes, so the second is fitted with bars.
 */
describe.skipIf(!hasFfmpeg)("exporting a Video with Clip Mockups", () => {
  const dir = path.join(
    os.tmpdir(),
    `clip-mockup-export-${process.pid}-${nowMs()}`
  );
  let output: string;
  let commands: string[];

  beforeAll(async () => {
    fs.mkdirSync(dir, { recursive: true });
    lavfi(
      dir,
      "filmed.mkv",
      "color=c=lime:s=320x180:r=60:d=2[out0];sine=f=440:r=48000:d=2[out1]",
      ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"]
    );
    const still = ["-frames:v", "1"];
    lavfi(dir, "one.png", "color=c=red:s=640x360", still);
    // Square, so it is fitted inside the 16:9 frame with bars.
    lavfi(dir, "two.png", "color=c=blue:s=360x360", still);
    // Kokoro's shape: 24 kHz mono.
    const wav = ["-ar", "24000", "-ac", "1"];
    lavfi(dir, "one.wav", "sine=f=440:r=24000:d=1.2", wav);
    lavfi(dir, "two.wav", "sine=f=660:r=24000:d=0.8", wav);

    const result = await exportClips(dir, [
      {
        inputVideo: path.join(dir, "filmed.mkv"),
        startTime: 0,
        duration: 1,
        pauseType: "none",
        zoomType: "none",
        composite: null,
        layers: clipLayers(
          clipSource({
            videoFilename: path.join(dir, "filmed.mkv"),
            sourceStartTime: 0,
            sourceEndTime: 1,
            recordingSessionId: null,
            recordingSession: null,
          })
        ),
      },
      {
        kind: "clipMockup",
        imageFile: path.join(dir, "one.png"),
        audioFile: path.join(dir, "one.wav"),
        speechStartSeconds: 0.2,
        duration: 1.5,
      },
      {
        kind: "clipMockup",
        imageFile: path.join(dir, "two.png"),
        audioFile: path.join(dir, "two.wav"),
        speechStartSeconds: 0,
        duration: 1,
      },
    ]);
    output = result.output;
    commands = result.commands;
  }, 120_000);

  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("renders the Clip and each Clip Mockup as a segment of its own", () => {
    const segments = commands.filter(
      (c) => c.startsWith("[export:concat]") && c.includes("-filter_complex")
    );
    expect(segments).toHaveLength(3);
  });

  it("holds each frame for its segment, after the Clip, fitted to the format's frame", () => {
    const { streams } = probe(output);
    const video = streams.find((s) => s.codec_type === "video")!;
    expect([video.width, video.height]).toEqual([1920, 1080]);
    expect(Number(video.duration)).toBeCloseTo(3.5, 2);
    expect(pixel(output, 0.5, 960, 540)[1]).toBeGreaterThan(200);
    expect(pixel(output, 1.7, 960, 540)[0]).toBeGreaterThan(200);
    expect(pixel(output, 3.0, 960, 540)[2]).toBeGreaterThan(200);
    expect(Math.max(...pixel(output, 3.0, 100, 540))).toBeLessThan(30);
  });

  it("carries the voices as 48 kHz stereo, as long as the picture", () => {
    const audio = probe(output).streams.find((s) => s.codec_type === "audio")!;
    expect(Number(audio.sample_rate)).toBe(48000);
    expect(Number(audio.channels)).toBe(2);
    expect(Math.abs(Number(audio.duration) - 3.5)).toBeLessThan(0.15);
  });
});
