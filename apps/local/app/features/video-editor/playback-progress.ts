import {
  ANIMATIC_FPS,
  clipMockupSpeechSeconds,
  segmentFrames,
} from "@/features/animatic/animatic-timeline";
import type {
  Clip,
  ClipMockupOnTimeline,
  FrontendId,
  TimelineItem,
} from "./clip-state-reducer";
import { isChapter } from "./clip-utils";
import { getChapterForClip } from "./video-editor-selectors";

const clipMockupFrames = (mockup: ClipMockupOnTimeline): number =>
  segmentFrames(clipMockupSpeechSeconds(mockup)).durationInFrames;

const getItemDuration = (item: Clip | ClipMockupOnTimeline): number | null => {
  if (item.type === "clip-mockup") return clipMockupFrames(item) / ANIMATIC_FPS;
  if (item.type !== "on-database") return null;
  return item.sourceEndTime - item.sourceStartTime;
};

export interface ScrubRange {
  start: number;
  end: number;
}

export const getScrubRange = (
  item: Clip | ClipMockupOnTimeline | undefined
): ScrubRange | null => {
  if (item?.type === "clip-mockup") {
    const framesBeforeLast = clipMockupFrames(item) - 2;
    return { start: 0, end: Math.max(0, framesBeforeLast) / ANIMATIC_FPS };
  }
  if (item?.type !== "on-database") return null;
  return { start: item.sourceStartTime, end: item.sourceEndTime };
};

export const getItemPercentComplete = (
  item: Clip | ClipMockupOnTimeline,
  currentTimeInClip: number
): number => {
  const duration = getItemDuration(item);
  return duration ? Math.min(1, currentTimeInClip / duration) : 0;
};

export const getChapterPercentComplete = (params: {
  items: TimelineItem[];
  chapterId: FrontendId;
  currentClipId: FrontendId | undefined;
  currentTimeInClip: number;
}): number | null => {
  if (!params.currentClipId) return null;
  const playing = getChapterForClip(params.items, params.currentClipId);
  if (playing?.frontendId !== params.chapterId) return null;

  const titleIndex = params.items.findIndex(
    (item) => item.frontendId === params.chapterId
  );
  if (titleIndex === -1) return null;

  let total = 0;
  let elapsed = 0;
  let reachedCurrent = false;
  for (const item of params.items.slice(titleIndex + 1)) {
    if (isChapter(item)) break;
    const duration = getItemDuration(item) ?? 0;
    total += duration;
    if (item.frontendId === params.currentClipId) {
      elapsed += Math.min(duration, params.currentTimeInClip);
      reachedCurrent = true;
    } else if (!reachedCurrent) {
      elapsed += duration;
    }
  }

  if (total <= 0) return null;
  return Math.min(1, Math.max(0, elapsed / total));
};
