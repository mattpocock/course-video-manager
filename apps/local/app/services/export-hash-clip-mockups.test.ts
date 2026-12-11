import { describe, expect, it } from "vitest";
import {
  computeExportHash,
  computeVideoExportHash,
  exportClipMockupsOf,
  NO_CLIP_MOCKUPS,
  type ExportClip,
} from "@/services/export-hash";

const makeClip = (
  overrides: Partial<ExportClip> &
    Pick<ExportClip, "videoFilename" | "sourceStartTime" | "sourceEndTime">
): ExportClip => ({
  pauseType: "none",
  zoomType: "none",
  overlays: [],
  ...overrides,
});

describe("computeVideoExportHash", () => {
  const clips = [
    makeClip({
      videoFilename: "a.mp4",
      sourceStartTime: 0,
      sourceEndTime: 5,
    }),
    makeClip({
      videoFilename: "b.mp4",
      sourceStartTime: 0,
      sourceEndTime: 7,
    }),
  ];
  const timelineClips = [{ order: "a0" }, { order: "a3" }];
  const first = {
    order: "a1",
    imagePath: "a.png",
    audioPath: "a.wav",
    durationSeconds: 2,
  };
  const second = {
    order: "a4",
    imagePath: "b.png",
    audioPath: "b.wav",
    durationSeconds: 3.5,
  };
  const mockups = [first, second];
  const hashOf = (
    overrides: {
      lineageId?: string;
      format?: string;
      clipMockups?: typeof mockups;
    } = {}
  ) =>
    computeVideoExportHash({
      clips,
      format: overrides.format ?? "landscape",
      storageRoots: [],
      clipMockups: exportClipMockupsOf(
        overrides.lineageId ?? "lineage-1",
        timelineClips,
        overrides.clipMockups ?? mockups
      ),
    });

  it("hashes a Video with no Clip Mockups exactly as its Clips alone", () => {
    expect(hashOf({ clipMockups: [] })).toBe(
      computeExportHash(clips, "landscape", [])
    );
    expect(
      computeVideoExportHash({
        clips,
        format: "landscape",
        storageRoots: [],
        clipMockups: NO_CLIP_MOCKUPS,
      })
    ).toBe(computeExportHash(clips, "landscape", []));
  });

  it("is null for a Video with neither Clips nor Clip Mockups", () => {
    expect(
      computeVideoExportHash({
        clips: [],
        format: "landscape",
        storageRoots: [],
        clipMockups: NO_CLIP_MOCKUPS,
      })
    ).toBeNull();
  });

  it("addresses a Video of Clip Mockups alone", () => {
    expect(
      computeVideoExportHash({
        clips: [],
        format: "landscape",
        storageRoots: [],
        clipMockups: exportClipMockupsOf("lineage-1", [], mockups),
      })
    ).toMatch(/^[0-9a-f]{32}$/);
  });

  it("moves when a Clip Mockup's frame, voice, length or position changes", () => {
    const base = hashOf();
    expect(hashOf()).toBe(base);
    for (const changed of [
      hashOf({ clipMockups: [{ ...first, imagePath: "c.png" }, second] }),
      hashOf({ clipMockups: [{ ...first, audioPath: "c.wav" }, second] }),
      hashOf({ clipMockups: [{ ...first, durationSeconds: 2.1 }, second] }),
      hashOf({ clipMockups: [{ ...first, order: "a3V" }, second] }),
      hashOf({
        clipMockups: [
          { ...first, order: "a5" },
          { ...second, order: "a4" },
        ],
      }),
      hashOf({ lineageId: "lineage-2" }),
      hashOf({ format: "short" }),
    ]) {
      expect(changed).not.toBe(base);
    }
  });

  it("places each Clip Mockup by how many Clips come before it", () => {
    expect(
      exportClipMockupsOf("lineage-1", timelineClips, mockups).placed.map(
        (m) => m.afterClips
      )
    ).toEqual([1, 2]);
  });
});
