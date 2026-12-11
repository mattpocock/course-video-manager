import { preloadedAround } from "./preloaded-clips";
import type { FrontendId } from "./clip-state-reducer";
import type { videoStateReducer } from "./video-state-reducer";

type State = videoStateReducer.State;

export interface PlaybackTimeline {
  itemIds: FrontendId[];
  clipIds: FrontendId[];
  playableIds: FrontendId[];
}

export const makePlaybackTimeline = (
  itemIds: FrontendId[],
  clipIds: FrontendId[],
  clipMockupIds: FrontendId[]
): PlaybackTimeline => {
  const playable = new Set([...clipIds, ...clipMockupIds]);
  return {
    itemIds,
    clipIds,
    playableIds: itemIds.filter((itemId) => playable.has(itemId)),
  };
};

export const preloadFor = (
  { clipIds, playableIds }: PlaybackTimeline,
  state: State
): State => {
  const currentId = state.currentClipId;
  if (!currentId) return state;
  const anchor = clipIds.includes(currentId)
    ? currentId
    : playableIds
        .slice(playableIds.indexOf(currentId) + 1)
        .find((id) => clipIds.includes(id));
  if (!anchor) return state;
  return {
    ...state,
    clipIdsPreloaded: preloadedAround(clipIds, anchor, state.selectedClipsSet),
  };
};

export const firstPlayableAfter = (
  { itemIds, playableIds }: PlaybackTimeline,
  index: number
): FrontendId | undefined => {
  const playable = new Set(playableIds);
  return itemIds.slice(index + 1).find((itemId) => playable.has(itemId));
};

export const clipFinished = (
  timeline: PlaybackTimeline,
  state: State
): State => {
  const { playableIds } = timeline;
  const current = state.currentClipId;
  const currentIndex = playableIds.findIndex((id) => id === current);
  if (!current || currentIndex === -1) {
    return state;
  }

  const next = playableIds[currentIndex + 1];
  if (!next) {
    return { ...state, runningState: "paused", scrubSeekTime: undefined };
  }
  const selectionFollows =
    state.selectedClipsSet.size === 1 && state.selectedClipsSet.has(current);
  return preloadFor(timeline, {
    ...state,
    currentClipId: next,
    selectedClipsSet: selectionFollows
      ? new Set([next])
      : state.selectedClipsSet,
    scrubSeekTime: undefined,
  });
};
