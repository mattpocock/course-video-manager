import type { clipStateReducer } from "./clip-state-reducer";
import type {
  ClipMockupOnTimeline,
  ClipOnDatabase,
  ClipOptimisticallyAdded,
} from "./clip-state-reducer.types";
import {
  withClipMockupWriteBegun,
  withClipMockupWriteEnded,
} from "./clip-state-reducer-clip-mockups-read";
import { itemsWithClipMockupStepped } from "./clip-state-reducer-timeline";
import { nowMs } from "@/packages/clock";

type RestoreClip = Extract<clipStateReducer.Action, { type: "restore-clip" }>;
type ClipRestoreFailed = Extract<
  clipStateReducer.Action,
  { type: "clip-restore-failed" }
>;
type ClipMockupsWriteFailed = Extract<
  clipStateReducer.Action,
  { type: "clip-mockups-write-failed" }
>;
type ClipMockupMoveFailed = Extract<
  clipStateReducer.Action,
  { type: "clip-mockup-move-failed" }
>;

export const withWriteFailure = (
  state: clipStateReducer.State,
  failure: { effectType: string; message: string; refused: boolean }
): clipStateReducer.State =>
  failure.refused
    ? {
        ...state,
        refusal: { message: failure.message, timestamp: nowMs() },
      }
    : {
        ...state,
        error: {
          message: failure.message,
          effectType: failure.effectType,
          timestamp: nowMs(),
        },
      };

const restoreClipMockup = (
  state: clipStateReducer.State,
  item: ClipMockupOnTimeline,
  exec: Parameters<typeof clipStateReducer>[2]
): clipStateReducer.State => {
  if (!item.shouldArchive) return state;
  exec({ type: "unarchive-clip-mockups", clipMockupIds: [item.clipMockupId] });
  const { shouldArchive: _, ...restored } = item;
  return withClipMockupWriteBegun({
    ...state,
    items: state.items.map((each) => (each === item ? restored : each)),
  });
};

/**
 * Restore an archived Clip, optimistically. Any Clip restores, whichever
 * Recorder filmed it: a Clip's Recorder is its own (ADR 0036, mattpocock/personal-wiki#1014).
 */
export const handleRestoreClip = (
  state: clipStateReducer.State,
  action: RestoreClip,
  exec: Parameters<typeof clipStateReducer>[2]
): clipStateReducer.State => {
  const item = state.items.find((c) => c.frontendId === action.clipId);

  if (item?.type === "clip-mockup") {
    return restoreClipMockup(state, item, exec);
  }

  if (
    !item ||
    (item.type !== "optimistically-added" && item.type !== "on-database") ||
    !item.shouldArchive
  ) {
    return state;
  }

  if (item.type === "on-database") {
    exec({ type: "unarchive-clips", clipIds: [item.databaseId] });
  }

  return {
    ...state,
    items: state.items.map((c) => {
      if (c.frontendId === action.clipId) {
        const { shouldArchive: _, ...rest } = c as
          ClipOnDatabase | ClipOptimisticallyAdded;
        return rest;
      }
      return c;
    }),
  };
};

/**
 * The server did not restore these Clips: archive them again so the editor
 * matches the database. The failure is fatal, like every other.
 */
export const handleClipRestoreFailed = (
  state: clipStateReducer.State,
  action: ClipRestoreFailed
): clipStateReducer.State => {
  const failed = new Set<string>(action.clipIds);
  const items = state.items.map((item) =>
    item.type === "on-database" && failed.has(item.databaseId)
      ? { ...item, shouldArchive: true }
      : item
  );

  return withWriteFailure(
    { ...state, items },
    {
      effectType: "unarchive-clips",
      message: action.message,
      refused: action.refused,
    }
  );
};

export const handleClipMockupsWriteFailed = (
  state: clipStateReducer.State,
  action: ClipMockupsWriteFailed
): clipStateReducer.State => {
  const failed = new Set(action.clipMockupIds);
  const archived = action.effectType === "unarchive-clip-mockups";
  const items = state.items.map((item) => {
    if (item.type !== "clip-mockup" || !failed.has(item.clipMockupId)) {
      return item;
    }
    const { shouldArchive: _, ...active } = item;
    return archived ? { ...active, shouldArchive: true } : active;
  });

  return withClipMockupWriteEnded(
    withWriteFailure({ ...state, items }, action)
  );
};

export const handleClipMockupMoveFailed = (
  state: clipStateReducer.State,
  action: ClipMockupMoveFailed
): clipStateReducer.State => {
  const index = state.items.findIndex(
    (item) =>
      item.type === "clip-mockup" && item.clipMockupId === action.clipMockupId
  );
  const steppedBack =
    index === -1
      ? null
      : itemsWithClipMockupStepped(
          state.items,
          index,
          action.direction === "up" ? "down" : "up"
        );
  return withClipMockupWriteEnded(
    withWriteFailure(
      { ...state, items: steppedBack ?? state.items },
      {
        effectType: "reorder-clip-mockup",
        message: action.message,
        refused: action.refused,
      }
    )
  );
};
