import {
  ANIMATIC_FPS,
  clipMockupSpeechSeconds,
  segmentFrames,
} from "@/features/animatic/animatic-timeline";
import type { FrontendId, TimelineItem } from "./clip-state-reducer";
import { isChapter } from "./clip-utils";

export const itemSeconds = (item: TimelineItem): number => {
  switch (item.type) {
    case "on-database":
    case "effect-clip-optimistically-added":
      return item.sourceEndTime - item.sourceStartTime;
    case "clip-mockup":
      return (
        segmentFrames(clipMockupSpeechSeconds(item)).durationInFrames /
        ANIMATIC_FPS
      );
    case "optimistically-added":
    case "chapter-on-database":
    case "chapter-optimistically-added":
      return 0;
  }
};

export const getTotalDuration = (items: readonly TimelineItem[]): number =>
  items.reduce((total, item) => total + itemSeconds(item), 0);

export const getChapterRunTime = (
  items: readonly TimelineItem[],
  chapterId: FrontendId
): number => {
  const titleIndex = items.findIndex((item) => item.frontendId === chapterId);
  const below = items.slice(titleIndex + 1);
  const nextTitle = below.findIndex(isChapter);
  return getTotalDuration(nextTitle === -1 ? below : below.slice(0, nextTitle));
};
