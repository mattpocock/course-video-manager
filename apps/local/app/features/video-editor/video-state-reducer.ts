import type { EffectReducer } from "use-effect-reducer";
import { preloadedAround } from "./preloaded-clips";
import type { FrontendId } from "./clip-state-reducer";
import type { AnimaticNeighbours } from "@/features/animatic/animatic-course-walk";
import {
  chosenRate,
  filmingToggled,
  sectionReviewOpened,
  stepPlayhead,
  type SectionReviewAction,
  type SectionReviewEffect,
} from "./section-review/video-state-reducer-review";
import { isDroppedWithoutReplay } from "./video-state-reducer-replay";
import {
  clipFinished,
  firstPlayableAfter,
  makePlaybackTimeline,
  preloadFor,
  type PlaybackTimeline as Timeline,
} from "./video-state-reducer-playback";

export type RunningState = "playing" | "paused";

export namespace videoStateReducer {
  export interface State {
    clipIdsPreloaded: Set<FrontendId>;
    runningState: RunningState;
    currentClipId: FrontendId | undefined;
    currentTimeInClip: number;
    playheadRestarts: number;
    selectedClipsSet: Set<FrontendId>;
    playbackRate: number;
    /**
     * Whether to show the last frame of the video.
     */
    showLastFrameOfVideo: boolean;
    /**
     * When set, the preview video should seek to this absolute time
     * in the source footage. Used for frame-by-frame scrubbing.
     */
    scrubSeekTime: number | undefined;
    /**
     * Whether this layout plays Clips back. The Streaming tab's does not: no
     * key or teleprompter mark plays a Clip or edits the timeline there.
     */
    replay: boolean;
  }

  export type Effect =
    | SectionReviewEffect
    | {
        type: "archive-clips";
        clipIds: FrontendId[];
      }
    | {
        type: "retranscribe-clips";
        clipIds: FrontendId[];
      }
    | {
        type: "toggle-pause-for-clip";
        clipId: FrontendId;
      }
    | {
        type: "toggle-zoom-for-clip";
        clipId: FrontendId;
      }
    | {
        type: "move-clip";
        clipId: FrontendId;
        direction: "up" | "down";
      }
    | {
        type: "create-video-from-selection";
        clipIds: FrontendId[];
        chapterIds: FrontendId[];
        title: string;
        mode: "copy" | "move";
      };

  export type Action =
    | SectionReviewAction
    | {
        type: "press-pause";
      }
    | {
        type: "press-play";
      }
    | {
        type: "click-clip";
        clipId: FrontendId;
        ctrlKey: boolean;
        shiftKey: boolean;
      }
    | {
        type: "update-clip-current-time";
        time: number;
      }
    | {
        type: "clip-finished";
      }
    | {
        type: "press-delete";
      }
    | {
        type: "press-space-bar";
      }
    | {
        type: "press-return";
      }
    | {
        type: "press-arrow-left";
      }
    | {
        type: "press-arrow-right";
      }
    | {
        type: "press-arrow-up";
      }
    | {
        type: "press-arrow-down";
      }
    | {
        type: "press-l";
      }
    | {
        type: "press-home";
      }
    | {
        type: "press-end";
      }
    | {
        type: "press-k";
      }
    | {
        type: "toggle-last-frame-of-video";
      }
    | {
        type: "delete-clip";
        clipId: FrontendId;
      }
    | {
        type: "retranscribe-clip";
        clipId: FrontendId;
      }
    | {
        /** Re-transcribe a whole Video's worth of Clips in one pass (#1571). */
        type: "retranscribe-clips";
        clipIds: FrontendId[];
      }
    | {
        type: "pause-toggle-key-pressed";
      }
    | {
        type: "press-alt-arrow-up";
      }
    | {
        type: "press-alt-arrow-down";
      }
    | {
        /**
         * A dot was clicked on the teleprompter glass. Plays its Clip, or
         * pauses it if it is the one already playing.
         */
        type: "click-teleprompter-mark";
        clipId: FrontendId;
      }
    | {
        /** The timeline's Clips changed, e.g. a Stream Deck delete. */
        type: "timeline-clips-changed";
        clipIds: FrontendId[];
      }
    | {
        type: "play-from-chapter";
        chapterId: FrontendId;
      }
    | {
        type: "scrub-to-time";
        time: number;
      }
    | {
        /** A copied link named this item, and the timeline has it. */
        type: "deep-link-target-found";
        itemId: FrontendId;
      }
    | {
        type: "create-video-from-selection-confirmed";
        title: string;
        mode: "copy" | "move";
      };
}

const preloadSelectedClips = (
  clipIds: FrontendId[],
  state: videoStateReducer.State
): videoStateReducer.State => {
  if (!state.currentClipId || !clipIds.includes(state.currentClipId)) {
    return state;
  }
  return {
    ...state,
    clipIdsPreloaded: preloadedAround(
      clipIds,
      state.currentClipId,
      state.selectedClipsSet
    ),
  };
};

type State = videoStateReducer.State;
type Action = videoStateReducer.Action;
type Exec = Parameters<
  EffectReducer<State, Action, videoStateReducer.Effect>
>[2];
type ActionOf<T extends Action["type"]> = Extract<Action, { type: T }>;

const flipRunningState = (runningState: RunningState): RunningState =>
  runningState === "playing" ? "paused" : "playing";

/** The item selected most recently, if any. */
const lastSelected = (state: State): FrontendId | undefined =>
  Array.from(state.selectedClipsSet).pop();

/** Start playing `clipId` (a Clip or a Clip Mockup) from its start, selecting only it. */
const playClip = (
  timeline: Timeline,
  state: State,
  clipId: FrontendId
): State =>
  preloadFor(timeline, {
    ...state,
    currentClipId: clipId,
    runningState: "playing",
    currentTimeInClip: 0,
    selectedClipsSet: new Set([clipId]),
  });

/** Toggle play/pause; playing clears the scrub and the last frame. */
const togglePlayback = (state: State): State => {
  const runningState = flipRunningState(state.runningState);
  return {
    ...state,
    runningState,
    scrubSeekTime: runningState === "playing" ? undefined : state.scrubSeekTime,
    showLastFrameOfVideo:
      runningState === "playing" ? false : state.showLastFrameOfVideo,
  };
};

/** `press-l` plays at 2x, `press-k` at 1x; at that rate already, toggles. */
const pressRateKey = (state: State, playbackRate: number): State => {
  if (state.playbackRate === playbackRate) {
    return {
      ...state,
      playbackRate,
      runningState: flipRunningState(state.runningState),
    };
  }
  return { ...state, playbackRate, runningState: "playing" };
};

const pressReturnOnChapter = (
  timeline: Timeline,
  state: State,
  chapterId: FrontendId
): State => {
  // If it's a chapter, find the first clip after it and play from there
  const chapterIndex = timeline.itemIds.findIndex((id) => id === chapterId);
  if (chapterIndex === -1) {
    return state;
  }
  const firstClipAfterSection = firstPlayableAfter(timeline, chapterIndex);
  if (!firstClipAfterSection) {
    // No clip after this section
    return state;
  }
  return playClip(timeline, state, firstClipAfterSection);
};

const pressReturn = (timeline: Timeline, state: State): State => {
  const newRunningState = flipRunningState(state.runningState);
  const newShowLastFrameOfVideo =
    newRunningState === "playing" ? false : state.showLastFrameOfVideo;
  if (state.selectedClipsSet.size === 0) {
    return {
      ...state,
      runningState: newRunningState,
      showLastFrameOfVideo: newShowLastFrameOfVideo,
    };
  }
  const mostRecentItemId = lastSelected(state)!;

  // A Chapter: neither a Clip nor a Clip Mockup.
  if (!timeline.playableIds.includes(mostRecentItemId)) {
    return pressReturnOnChapter(timeline, state, mostRecentItemId);
  }

  if (state.currentClipId === mostRecentItemId) {
    return {
      ...state,
      selectedClipsSet: new Set([state.currentClipId]),
      runningState: newRunningState,
      showLastFrameOfVideo: newShowLastFrameOfVideo,
    };
  }

  return playClip(timeline, state, mostRecentItemId);
};

const clickTeleprompterMark = (
  timeline: Timeline,
  state: State,
  action: ActionOf<"click-teleprompter-mark">
): State => {
  // A mark can outlive its Clip on the glass by a push; a Clip that is
  // no longer on the timeline has nothing to play.
  if (!timeline.clipIds.includes(action.clipId)) return state;

  if (state.currentClipId === action.clipId) {
    return togglePlayback(state);
  }

  return preloadSelectedClips(timeline.clipIds, {
    ...state,
    currentClipId: action.clipId,
    runningState: "playing",
    currentTimeInClip: 0,
    scrubSeekTime: undefined,
    showLastFrameOfVideo: false,
    selectedClipsSet: new Set([action.clipId]),
  });
};

const playFromChapter = (
  timeline: Timeline,
  state: State,
  action: ActionOf<"play-from-chapter">
): State => {
  // Find the chapter's position in itemIds
  const chapterIndex = timeline.itemIds.findIndex(
    (id) => id === action.chapterId
  );
  if (chapterIndex === -1) {
    return state;
  }

  const firstClipAfterSection = firstPlayableAfter(timeline, chapterIndex);
  if (!firstClipAfterSection) {
    // No clip after this section, just select the chapter
    return {
      ...state,
      selectedClipsSet: new Set([action.chapterId]),
    };
  }

  // Play from the first clip after the section
  return playClip(timeline, state, firstClipAfterSection);
};

/** Ctrl-click toggles the clip in the selection. */
const ctrlClickClip = (
  { clipIds }: Timeline,
  state: State,
  clipId: FrontendId
): State => {
  const newSelectedClipsSet = new Set(state.selectedClipsSet);
  if (newSelectedClipsSet.has(clipId)) {
    newSelectedClipsSet.delete(clipId);
  } else {
    newSelectedClipsSet.add(clipId);
  }
  return preloadSelectedClips(clipIds, {
    ...state,
    selectedClipsSet: newSelectedClipsSet,
  });
};

/** Shift-click selects the range from the last selected item. */
const shiftClickClip = (
  { itemIds, clipIds }: Timeline,
  state: State,
  clipId: FrontendId
): State => {
  const mostRecentItemId = lastSelected(state);
  if (!mostRecentItemId) {
    return preloadSelectedClips(clipIds, {
      ...state,
      selectedClipsSet: new Set([clipId]),
    });
  }

  const mostRecentItemIndex = itemIds.findIndex(
    (itemId) => itemId === mostRecentItemId
  );
  if (mostRecentItemIndex === -1) {
    return state;
  }

  const newItemIndex = itemIds.findIndex((itemId) => itemId === clipId);
  if (newItemIndex === -1) {
    return state;
  }
  const firstIndex = Math.min(mostRecentItemIndex, newItemIndex);
  const lastIndex = Math.max(mostRecentItemIndex, newItemIndex);

  return preloadSelectedClips(clipIds, {
    ...state,
    selectedClipsSet: new Set(itemIds.slice(firstIndex, lastIndex + 1)),
  });
};

/** A plain click selects the clip, or plays it if it is the only one selected. */
const plainClickClip = (
  timeline: Timeline,
  state: State,
  clipId: FrontendId
): State => {
  const { clipIds } = timeline;
  if (state.selectedClipsSet.size > 1) {
    return preloadSelectedClips(clipIds, {
      ...state,
      selectedClipsSet: new Set([clipId]),
    });
  }

  if (
    state.selectedClipsSet.has(clipId) &&
    timeline.playableIds.includes(clipId)
  ) {
    return preloadFor(timeline, {
      ...state,
      currentClipId: clipId,
      runningState: "playing",
      currentTimeInClip: 0,
    });
  }
  return preloadSelectedClips(clipIds, {
    ...state,
    selectedClipsSet: new Set([clipId]),
  });
};

const clickClip = (
  timeline: Timeline,
  state: State,
  action: ActionOf<"click-clip">
): State => {
  // Clear scrub state on any clip interaction
  const s = { ...state, scrubSeekTime: undefined };
  if (action.ctrlKey) return ctrlClickClip(timeline, s, action.clipId);
  if (action.shiftKey) return shiftClickClip(timeline, s, action.clipId);
  return plainClickClip(timeline, s, action.clipId);
};

/** The clip to select once the selected items are deleted. */
const clipToSelectAfterDelete = (
  playableIds: FrontendId[],
  state: State
): FrontendId | undefined => {
  // Find clips that are being deleted (for selection management)
  const lastClipBeingDeletedIndex = playableIds.findLastIndex((clipId) =>
    state.selectedClipsSet.has(clipId)
  );
  if (lastClipBeingDeletedIndex === -1) {
    // Only chapters were selected, keep first clip selected
    return playableIds[0];
  }
  return (
    playableIds[lastClipBeingDeletedIndex + 1] ??
    playableIds[lastClipBeingDeletedIndex - 1] ??
    playableIds[0]
  );
};

const pressDelete = (timeline: Timeline, state: State, exec: Exec): State => {
  // Handle deletion of both clips and chapters
  if (state.selectedClipsSet.size === 0) {
    return state;
  }

  // Determine next item to select (a Clip or Clip Mockup, not a Chapter)
  const newSelectedClipId = clipToSelectAfterDelete(
    timeline.playableIds,
    state
  );

  const isCurrentClipDeleted =
    state.currentClipId && state.selectedClipsSet.has(state.currentClipId);

  exec({
    type: "archive-clips",
    clipIds: Array.from(state.selectedClipsSet),
  });

  return preloadFor(timeline, {
    ...state,
    selectedClipsSet: new Set(
      [newSelectedClipId].filter((id) => id !== undefined)
    ),
    runningState: isCurrentClipDeleted ? "paused" : state.runningState,
    currentClipId: isCurrentClipDeleted
      ? newSelectedClipId!
      : state.currentClipId,
  });
};

/** Arrow keys move the selection one item back (-1) or forward (+1). */
const pressArrow = (
  { itemIds, clipIds }: Timeline,
  state: State,
  step: -1 | 1
): State => {
  if (state.selectedClipsSet.size === 0 && state.currentClipId) {
    return preloadSelectedClips(clipIds, {
      ...state,
      selectedClipsSet: new Set([state.currentClipId]),
    });
  }

  const mostRecentItemId = lastSelected(state)!;
  const currentItemIndex = itemIds.findIndex(
    (itemId) => itemId === mostRecentItemId
  );
  const targetItem = itemIds[currentItemIndex + step];
  if (!targetItem) {
    return state;
  }
  return preloadSelectedClips(clipIds, {
    ...state,
    selectedClipsSet: new Set([targetItem]),
  });
};

const deleteClip = (
  timeline: Timeline,
  state: State,
  action: ActionOf<"delete-clip">,
  exec: Exec
): State => {
  exec({
    type: "archive-clips",
    clipIds: [action.clipId],
  });

  const { playableIds } = timeline;
  const deletedClipIndex = playableIds.findIndex((id) => id === action.clipId);
  const nextClip =
    playableIds[deletedClipIndex + 1] ??
    playableIds[deletedClipIndex - 1] ??
    playableIds[0];

  return preloadFor(timeline, {
    ...state,
    selectedClipsSet: new Set([nextClip].filter((id) => id !== undefined)),
    runningState:
      state.currentClipId === action.clipId ? "paused" : state.runningState,
  });
};

const createVideoFromSelectionConfirmed = (
  { clipIds }: Timeline,
  state: State,
  action: ActionOf<"create-video-from-selection-confirmed">,
  exec: Exec
): State => {
  // Separate clips from chapters based on what's in clipIds array
  const clipIdsSet = new Set(clipIds);
  const selectedClipIds: FrontendId[] = [];
  const selectedChapterIds: FrontendId[] = [];

  for (const id of state.selectedClipsSet) {
    if (clipIdsSet.has(id)) {
      selectedClipIds.push(id);
    } else {
      selectedChapterIds.push(id);
    }
  }

  exec({
    type: "create-video-from-selection",
    clipIds: selectedClipIds,
    chapterIds: selectedChapterIds,
    title: action.title,
    mode: action.mode,
  });

  // In move mode, clear selection (items are being moved away)
  // In copy mode, keep selection unchanged (items remain in place)
  if (action.mode === "move") {
    return {
      ...state,
      selectedClipsSet: new Set<FrontendId>(),
    };
  }

  return state;
};

/** Declare `effect` for the most recently selected clip, if any. */
const execForLastSelected = (
  state: State,
  exec: Exec,
  effect: (clipId: FrontendId) => videoStateReducer.Effect
): State => {
  const selectedClipId = lastSelected(state);
  if (selectedClipId) {
    exec(effect(selectedClipId));
  }
  return state;
};

/**
 * Creates the video editor reducer.
 *
 * @param itemIds - All timeline item IDs (clips, Clip Mockups and chapters) for navigation (arrow keys, Home/End)
 * @param clipIds - Only clip IDs (subset of itemIds): what has video to preload,
 *                  delete and re-transcribe
 * @param clipMockupIds - The Clip Mockups (subset of itemIds), which playback
 *                  walks along with the Clips
 * @param courseWalk - The Videos around this one while the author reviews a
 *                  Section, so LEFT and RIGHT step the playhead and walk on
 *                  into them; `null` otherwise, so they move the selection
 */
export const makeVideoEditorReducer = (
  itemIds: FrontendId[],
  clipIds: FrontendId[],
  clipMockupIds: FrontendId[] = [],
  courseWalk: AnimaticNeighbours | null = null
): EffectReducer<
  videoStateReducer.State,
  videoStateReducer.Action,
  videoStateReducer.Effect
> => {
  const timeline = makePlaybackTimeline(itemIds, clipIds, clipMockupIds);
  return (state, action, exec) => {
    if (isDroppedWithoutReplay(state, action)) return state;
    switch (action.type) {
      case "toggle-last-frame-of-video":
        return {
          ...state,
          showLastFrameOfVideo: !state.showLastFrameOfVideo,
          runningState: "paused",
        };
      case "scrub-to-time":
        return {
          ...state,
          runningState: "paused",
          scrubSeekTime: action.time,
        };
      case "press-space-bar":
        return togglePlayback(state);
      case "press-home": {
        const firstItem = itemIds[0];
        if (!firstItem) return state;
        return { ...state, selectedClipsSet: new Set([firstItem]) };
      }
      case "press-end": {
        const lastItem = itemIds[itemIds.length - 1];
        if (!lastItem) return state;
        return { ...state, selectedClipsSet: new Set([lastItem]) };
      }
      case "press-l":
        return chosenRate(pressRateKey(state, 2), courseWalk, exec);
      case "press-k":
        return chosenRate(pressRateKey(state, 1), courseWalk, exec);
      case "playback-rate-chosen":
        return chosenRate(
          { ...state, playbackRate: action.playbackRate },
          courseWalk,
          exec
        );
      case "filming-toggled":
        return filmingToggled(state, action);
      case "section-review-opened":
        return sectionReviewOpened(timeline, state, action);
      case "press-pause":
        return { ...state, runningState: "paused" };
      case "press-play":
        return { ...state, runningState: "playing" };
      case "press-return":
        return pressReturn(timeline, state);
      case "click-teleprompter-mark":
        return clickTeleprompterMark(timeline, state, action);
      case "timeline-clips-changed": {
        // A deleted Clip can't stay playing: the glass would hide its red dot.
        const gone = state.currentClipId;
        if (!gone || action.clipIds.includes(gone)) return state;
        return { ...state, runningState: "paused", currentClipId: undefined };
      }
      case "play-from-chapter":
        return playFromChapter(timeline, state, action);
      case "deep-link-target-found":
        return { ...state, selectedClipsSet: new Set([action.itemId]) };
      case "click-clip":
        return clickClip(timeline, state, action);
      case "press-delete":
        return pressDelete(timeline, state, exec);
      case "update-clip-current-time":
        return { ...state, currentTimeInClip: action.time };
      case "clip-finished":
        return clipFinished(timeline, state);
      case "press-arrow-left":
      case "press-arrow-right":
      case "press-ctrl-arrow-left":
      case "press-ctrl-arrow-right":
        return courseWalk
          ? stepPlayhead(timeline, state, action.type, courseWalk, exec)
          : pressArrow(timeline, state, action.type.endsWith("left") ? -1 : 1);
      case "press-arrow-up":
        return pressArrow(timeline, state, -1);
      case "press-arrow-down":
        return pressArrow(timeline, state, 1);
      case "delete-clip":
        return deleteClip(timeline, state, action, exec);
      case "retranscribe-clips":
        // The Video-wide re-transcribe (#1571). The caller names the Clips
        // because only it can tell which of them are on the database — this
        // reducer holds ids, not Clips.
        if (action.clipIds.length > 0) {
          exec({ type: "retranscribe-clips", clipIds: action.clipIds });
        }
        return state;
      case "retranscribe-clip":
        exec({ type: "retranscribe-clips", clipIds: [action.clipId] });
        return state;
      case "pause-toggle-key-pressed":
        return execForLastSelected(state, exec, (clipId) => ({
          type: "toggle-pause-for-clip",
          clipId,
        }));
      case "press-alt-arrow-up":
        return execForLastSelected(state, exec, (clipId) => ({
          type: "move-clip",
          clipId,
          direction: "up",
        }));
      case "press-alt-arrow-down":
        return execForLastSelected(state, exec, (clipId) => ({
          type: "move-clip",
          clipId,
          direction: "down",
        }));
      case "create-video-from-selection-confirmed":
        return createVideoFromSelectionConfirmed(timeline, state, action, exec);
    }
    action satisfies never;
  };
};
