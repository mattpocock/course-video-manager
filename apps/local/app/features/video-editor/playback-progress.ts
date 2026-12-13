import { ANIMATIC_FPS } from "@/features/animatic/animatic-timeline";
import type {
  Clip,
  ClipMockupOnTimeline,
  FrontendId,
  TimelineItem,
} from "./clip-state-reducer";
import { getChapterRunTime, getTotalDuration, itemSeconds } from "./run-times";
import { getChapterForClip } from "./video-editor-selectors";

export interface ScrubRange {
  start: number;
  end: number;
}

export const getScrubRange = (
  item: Clip | ClipMockupOnTimeline | undefined
): ScrubRange | null => {
  if (item?.type === "clip-mockup") {
    const frameBeforeLast = itemSeconds(item) - 2 / ANIMATIC_FPS;
    return { start: 0, end: Math.max(0, frameBeforeLast) };
  }
  if (item?.type !== "on-database") return null;
  return { start: item.sourceStartTime, end: item.sourceEndTime };
};

const fractionOf = (elapsed: number, total: number): number =>
  Math.min(1, Math.max(0, elapsed / total));

export const getItemPercentComplete = (
  item: Clip | ClipMockupOnTimeline,
  currentTimeInClip: number
): number => {
  const seconds = itemSeconds(item);
  return seconds > 0 ? fractionOf(currentTimeInClip, seconds) : 0;
};

export const getChapterPercentComplete = (params: {
  items: TimelineItem[];
  chapterId: FrontendId;
  currentClipId: FrontendId | undefined;
  currentTimeInClip: number;
}): number | null => {
  const { items, chapterId, currentClipId } = params;
  if (!currentClipId) return null;
  const playing = getChapterForClip(items, currentClipId);
  if (playing?.frontendId !== chapterId) return null;

  const indexOf = (id: FrontendId) =>
    items.findIndex((item) => item.frontendId === id);
  const current = items[indexOf(currentClipId)];
  const total = getChapterRunTime(items, chapterId);
  if (!current || total <= 0) return null;

  const played = items.slice(indexOf(chapterId) + 1, indexOf(currentClipId));
  const elapsed =
    getTotalDuration(played) +
    Math.min(itemSeconds(current), params.currentTimeInClip);
  return fractionOf(elapsed, total);
};
