import { Array as Arr } from "effect";
import { compareOrderStrings } from "@cvm/core/lib/sort-by-order";
import type { ClipMockupVoiceStatus } from "@cvm/core/features/clip-mockups/voice-status";
import { wholeExportFrameSeconds } from "@/packages/clip-source";
import { animaticExportBlocker } from "@/features/animatic/animatic-export";
import {
  ANIMATIC_FPS,
  clipMockupSpeechSeconds,
  segmentFrames,
} from "@/features/animatic/animatic-timeline";
import {
  askedClipDurationsInSeconds,
  expectedExportDurationInSeconds,
  paddedClipDurationsInSeconds,
  type ExportClipDuration,
  type SourceClipDuration,
} from "./export-duration-check";

export type ExportTimelineClipMockup = {
  readonly order: string;
  readonly line: string;
  readonly durationSeconds: number | null;
  readonly voiceStatus: ClipMockupVoiceStatus;
  readonly imagePath: string;
  readonly audioPath: string | null;
};

export type ExportTimelineItem<
  C extends SourceClipDuration,
  M extends ExportTimelineClipMockup,
> =
  | {
      readonly kind: "clip";
      readonly clip: C;
      readonly clipIndex: number;
      readonly duration: ExportClipDuration;
    }
  | {
      readonly kind: "clipMockup";
      readonly clipMockup: M;
      readonly position: number;
      readonly duration: ExportClipDuration;
    };

export const clipMockupHoldSeconds = (mockup: {
  readonly durationSeconds: number | null;
  readonly line: string;
}): number =>
  wholeExportFrameSeconds(
    segmentFrames(clipMockupSpeechSeconds(mockup)).durationInFrames /
      ANIMATIC_FPS
  );

export const planExportTimeline = <
  C extends SourceClipDuration & { readonly order: string },
  M extends ExportTimelineClipMockup,
>(
  clips: readonly C[],
  clipMockups: readonly M[]
) => {
  const lastIsClip =
    [
      ...clips.map((clip) => ({ isClip: true, order: clip.order })),
      ...clipMockups.map((mockup) => ({ isClip: false, order: mockup.order })),
    ]
      .sort((a, b) => compareOrderStrings(a.order, b.order))
      .at(-1)?.isClip ?? false;

  const hasClipMockups = clipMockups.length > 0;
  const clipDurations = hasClipMockups
    ? askedClipDurationsInSeconds(clips, {
        renderClipByClip: true,
        padLastClip: lastIsClip,
      })
    : paddedClipDurationsInSeconds(clips);

  const clipItems = Arr.zip(clips, clipDurations).map(
    ([clip, duration], clipIndex): ExportTimelineItem<C, M> => ({
      kind: "clip",
      clip,
      clipIndex,
      duration,
    })
  );
  const clipMockupItems = clipMockups.map(
    (clipMockup, index): ExportTimelineItem<C, M> => ({
      kind: "clipMockup",
      clipMockup,
      position: index + 1,
      duration: {
        duration: clipMockupHoldSeconds(clipMockup),
        pauseType: "none",
      },
    })
  );
  const orderOf = (item: ExportTimelineItem<C, M>) =>
    item.kind === "clip" ? item.clip.order : item.clipMockup.order;
  const items = [...clipItems, ...clipMockupItems].sort((a, b) =>
    compareOrderStrings(orderOf(a), orderOf(b))
  );

  return {
    items,
    clipDurations,
    hasClipMockups,
    expectedDurationInSeconds: expectedExportDurationInSeconds(
      items.map((item) => item.duration)
    ),
  };
};

export const exportClipMockupBlocker = (
  clipMockups: readonly Pick<
    ExportTimelineClipMockup,
    "voiceStatus" | "audioPath"
  >[]
): string | null =>
  clipMockups.length === 0
    ? null
    : animaticExportBlocker(
        clipMockups.map((mockup) => ({
          voiceStatus: mockup.voiceStatus,
          imageMissing: false,
          audioMissing: mockup.audioPath === null,
        }))
      );
