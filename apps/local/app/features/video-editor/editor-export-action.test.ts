import { describe, expect, it, vi } from "vitest";
import {
  createFrontendId,
  type TimelineItem,
} from "./clip-state-reducer.types";
import { editorExportAction } from "./editor-export-action";

const mockup = (
  voiceStatus: "pending" | "ready" | "failed",
  imageMissing = false
): TimelineItem => ({
  type: "clip-mockup",
  frontendId: createFrontendId(),
  clipMockupId: crypto.randomUUID(),
  line: "A planned line",
  imageUrl: "/frame.png",
  voiceStatus,
  voiceError: null,
  durationSeconds: voiceStatus === "ready" ? 2 : null,
  audioUrl: voiceStatus === "ready" ? "/voice.wav" : null,
  speechStartSeconds: 0,
  imageMissing,
});

describe("editorExportAction", () => {
  it("exports at once a Video with no Clip Mockups", () => {
    const onExport = vi.fn();
    expect(editorExportAction([], onExport)).toBe(onExport);
  });

  it("exports a Video whose Clip Mockups are all voiced", () => {
    const onExport = vi.fn();
    expect(
      editorExportAction([mockup("ready"), mockup("ready")], onExport)
    ).toBe(onExport);
  });

  it("is disabled while a Clip Mockup is unvoiced, naming it as the Export Job would", () => {
    const onExport = vi.fn();
    expect(
      editorExportAction(
        [mockup("ready"), mockup("pending"), mockup("failed")],
        onExport
      )
    ).toEqual({
      onSelect: onExport,
      disabled: true,
      description:
        "Cannot export yet: Clip Mockup 2: no voice yet; Clip Mockup 3: voice failed",
    });
  });

  it("is disabled while a Clip Mockup's frame is missing, naming it", () => {
    const onExport = vi.fn();
    expect(
      editorExportAction([mockup("ready"), mockup("ready", true)], onExport)
    ).toEqual({
      onSelect: onExport,
      disabled: true,
      description: "Cannot export yet: Clip Mockup 2: frame missing",
    });
  });
});
