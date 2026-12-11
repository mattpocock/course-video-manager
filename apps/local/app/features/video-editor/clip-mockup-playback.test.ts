import { fromPartial } from "@total-typescript/shoehorn";
import { describe, expect, it } from "vitest";
import { estimateSpokenSeconds } from "@cvm/core/features/clip-mockups/estimate-spoken-seconds";
import { animaticAudioToPrefetch } from "@/features/animatic/animatic-audio-prefetch";
import { CLIP_MOCKUP_GAP_SECONDS } from "@/features/animatic/animatic-timeline";
import type {
  ClipMockupOnTimeline,
  ClipOnDatabase,
  FrontendId,
  TimelineItem,
} from "./clip-state-reducer";
import {
  clipMockupAudioPrefetch,
  clipMockupPlayback,
} from "./clip-mockup-playback";

const brand = <T extends string>(s: string): T => s as T;
const id = (s: string) => brand<FrontendId>(s);

const voiced = (
  frontendId: string,
  overrides: Partial<ClipMockupOnTimeline> = {}
): ClipMockupOnTimeline => ({
  type: "clip-mockup",
  frontendId: id(frontendId),
  clipMockupId: `db-${frontendId}`,
  line: `The line of ${frontendId}`,
  imageUrl: `/api/clip-mockups/db-${frontendId}/image`,
  audioUrl: `/api/clip-mockups/db-${frontendId}/audio`,
  voiceStatus: "ready",
  voiceError: null,
  durationSeconds: 3,
  speechStartSeconds: 0.3,
  imageMissing: false,
  ...overrides,
});

const unvoiced = (frontendId: string): ClipMockupOnTimeline =>
  voiced(frontendId, {
    line: "five words in this line",
    voiceStatus: "pending",
    durationSeconds: null,
    audioUrl: null,
    speechStartSeconds: 0,
  });

const clip = (frontendId: string): ClipOnDatabase =>
  fromPartial({ type: "on-database", frontendId: id(frontendId) });

const FPS = 30;
const GAP_FRAMES = Math.round(CLIP_MOCKUP_GAP_SECONDS * FPS);

describe("clipMockupPlayback", () => {
  it("a voiced Mockup plays its voice, from where the speech starts, for the voice's length", () => {
    const { segment } = clipMockupPlayback(voiced("m1"), 4, "landscape");

    expect(segment.speechInFrames).toBe(3 * FPS);
    expect(segment.durationInFrames).toBe(3 * FPS + GAP_FRAMES);
    expect(segment.mockup).toMatchObject({
      position: 4,
      imageUrl: "/api/clip-mockups/db-m1/image",
      audioUrl: "/api/clip-mockups/db-m1/audio",
      audioMissing: false,
      speechStartSeconds: 0.3,
    });
  });

  it("an unvoiced Mockup plays silent, for its word-count estimate", () => {
    const mockup = unvoiced("m2");
    const { segment } = clipMockupPlayback(mockup, 1, "landscape");

    expect(segment.speechInFrames).toBe(
      Math.round(estimateSpokenSeconds(mockup.line) * FPS)
    );
    expect(segment.mockup.audioUrl).toBeNull();
    expect(segment.mockup.audioMissing).toBe(true);
  });

  it("a Short's Mockup plays at 9:16, a Landscape Video's at 16:9", () => {
    expect(clipMockupPlayback(voiced("m1"), 1, "short")).toMatchObject({
      compositionWidth: 1080,
      compositionHeight: 1920,
    });
    expect(clipMockupPlayback(voiced("m1"), 1, "landscape")).toMatchObject({
      compositionWidth: 1920,
      compositionHeight: 1080,
    });
  });
});

describe("clipMockupAudioPrefetch", () => {
  const items: TimelineItem[] = [
    clip("c1"),
    voiced("m1"),
    unvoiced("m2"),
    voiced("m3"),
    clip("c2"),
    voiced("m4"),
    voiced("m5"),
  ];
  const urlsFrom = (currentId: string) => {
    const { segments, activeIndex } = clipMockupAudioPrefetch(
      items,
      id(currentId)
    );
    return animaticAudioToPrefetch(segments, activeIndex);
  };

  it("from a Clip, the voices of the Mockups coming up are fetched ahead", () => {
    expect(urlsFrom("c1")).toEqual([
      "/api/clip-mockups/db-m1/audio",
      "/api/clip-mockups/db-m3/audio",
    ]);
  });

  it("from a playing Mockup, the ones after it, across a Clip", () => {
    expect(urlsFrom("m3")).toEqual([
      "/api/clip-mockups/db-m4/audio",
      "/api/clip-mockups/db-m5/audio",
    ]);
    expect(urlsFrom("c2")).toEqual([
      "/api/clip-mockups/db-m4/audio",
      "/api/clip-mockups/db-m5/audio",
    ]);
  });
});
