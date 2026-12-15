import { Array as Arr } from "effect";
import { describe, expect, it } from "vitest";
import { obsClipRow } from "@/test-utils/source-clip-rows";
import { buildClipConcatArgs } from "./clip-concat-args";
import {
  expectedExportDurationInSeconds,
  paddedClipDurationsInSeconds,
} from "./export-duration-check";

const filterGraph = (args: readonly string[]) =>
  args[args.indexOf("-filter_complex") + 1] ?? "";

describe("the single pass cuts each Clip onto the export's frame grid (#2807)", () => {
  const rows = [
    { ...obsClipRow(0), sourceStartTime: 2, sourceEndTime: 3.005 },
    {
      ...obsClipRow(0),
      sourceStartTime: 9,
      sourceEndTime: 10.005,
      pauseType: "long",
    },
    { ...obsClipRow(0), sourceStartTime: 20, sourceEndTime: 21.005 },
  ];
  const durations = paddedClipDurationsInSeconds(rows);
  const { args, expectedOutputDuration } = buildClipConcatArgs({
    clips: Arr.zip(rows, durations).map(([row, duration]) => ({
      inputVideo: "/footage/obs.mkv",
      startTime: row.sourceStartTime,
      ...duration,
    })),
    dimensions: { width: 1920, height: 1080 },
    outputFile: "/tmp/out.mp4",
  });

  it("expects exactly the length the CVM calculates", () => {
    expect(expectedOutputDuration).toBeCloseTo(
      expectedExportDurationInSeconds(durations),
      9
    );
  });

  it("resamples each Clip's picture to 60 fps and holds it to its whole frames: 61, 72 with its long Pause, 86 with the final padding", () => {
    const graph = filterGraph(args);
    expect(graph.match(/fps=60/g)).toHaveLength(3);
    expect(graph.match(/trim=end_frame=\d+/g)).toEqual([
      "trim=end_frame=61",
      "trim=end_frame=72",
      "trim=end_frame=86",
    ]);
  });

  it("pads and trims each Clip's sound to the same length", () => {
    const trims = [...filterGraph(args).matchAll(/apad,atrim=0:([\d.]+)/g)].map(
      (match) => Number(match[1]) * 60
    );
    expect(trims).toHaveLength(3);
    [61, 72, 86].forEach((frames, i) =>
      expect(trims[i]).toBeCloseTo(frames, 6)
    );
  });
});
