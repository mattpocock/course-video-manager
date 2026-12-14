import type { PauseType } from "@/services/video-processing-service";
import type { clipStateReducer } from "./clip-state-reducer";
import type {
  ClipOnDatabase,
  ClipOptimisticallyAdded,
} from "./clip-state-reducer.types";
import { withClipMockupWriteBegun } from "./clip-state-reducer-clip-mockups-read";
import { insertionPointAfterIndex } from "./insert-at-point";
import { canZoomClip, type ClipZoomType } from "@/features/videos/clip-zoom";
import { isTranscriptionPending } from "@/features/videos/transcription-status";
import { effectiveClipScene } from "@cvm/core/features/videos/effective-scene";
import { now } from "@/packages/clock";
import { chapterStepped } from "@cvm/core/lib/timeline-chapter-moves";
import { compareOrderStrings } from "@cvm/core/lib/sort-by-order";
import type { TimelineKey } from "@cvm/core/lib/timeline";
import { generateNKeysBetween } from "fractional-indexing";

type State = clipStateReducer.State;
type Action = clipStateReducer.Action;
type Exec = Parameters<typeof clipStateReducer>[2];
type Item = State["items"][number];

type ActionOf<T extends Action["type"]> = Extract<Action, { type: T }>;

/** A recorded Clip, saved or optimistic: not an Effect Clip, not a Chapter. */
type Clip = ClipOnDatabase | ClipOptimisticallyAdded;

const isClip = (item: Item | undefined): item is Clip =>
  item?.type === "on-database" || item?.type === "optimistically-added";

export const handleSetInsertionPointAfter = (
  state: State,
  action: ActionOf<"set-insertion-point-after">
): State => {
  const itemIndex = state.items.findIndex(
    (c) => c.frontendId === action.clipId
  );
  if (itemIndex === -1) {
    return state;
  }

  return {
    ...state,
    insertionPoint: insertionPointAfterIndex(state.items, itemIndex),
  };
};

export const handleSetInsertionPointBefore = (
  state: State,
  action: ActionOf<"set-insertion-point-before">
): State => {
  const itemIndex = state.items.findIndex(
    (c) => c.frontendId === action.clipId
  );
  if (itemIndex === -1) {
    return state;
  }

  return {
    ...state,
    insertionPoint: insertionPointAfterIndex(state.items, itemIndex - 1),
  };
};

/** Flip a Clip's pause, writing it through when the Clip is saved. */
const togglePause = (state: State, clipToToggle: Clip, exec: Exec): State => {
  const newPauseType: PauseType =
    clipToToggle.pauseType === "none" ? "long" : "none";

  // If it's a database clip, fire an effect to update the DB
  if (clipToToggle.type === "on-database") {
    exec({
      type: "update-pause",
      clipId: clipToToggle.databaseId,
      pauseType: newPauseType,
    });
  }

  return {
    ...state,
    items: state.items.map((item) =>
      item.frontendId === clipToToggle.frontendId && isClip(item)
        ? { ...item, pauseType: newPauseType }
        : item
    ),
  };
};

/** The Clip the insertion point sits after, if it sits after a Clip. */
const clipAtInsertionPoint = (state: State): Clip | undefined => {
  const point = state.insertionPoint;
  if (point.type === "end") {
    const lastItem = state.items.findLast(
      (item) => item.type !== "clip-mockup"
    );
    return isClip(lastItem) ? lastItem : undefined;
  }
  if (point.type === "after-clip") {
    const item = state.items.find((c) => c.frontendId === point.frontendClipId);
    return isClip(item) ? item : undefined;
  }
  // No clip before start, and don't toggle pause for chapters
  return undefined;
};

export const handleTogglePauseAtInsertionPoint = (
  state: State,
  exec: Exec
): State => {
  const clipToToggle = clipAtInsertionPoint(state);
  if (!clipToToggle) {
    return state;
  }
  return togglePause(state, clipToToggle, exec);
};

export const handleTogglePauseForClip = (
  state: State,
  action: ActionOf<"toggle-pause-for-clip">,
  exec: Exec
): State => {
  const item = state.items.find((c) => c.frontendId === action.clipId);
  if (!isClip(item)) {
    return state;
  }
  return togglePause(state, item, exec);
};

export const handleClipTextEdited = (
  state: State,
  action: ActionOf<"clip-text-edited">,
  exec: Exec
): State => {
  const item = state.items.find((c) => c.frontendId === action.clipId);
  const text = action.text.trim();
  // Only a saved Clip has text to edit, and not mid-Transcription: the
  // Transcription landing would overwrite the edit.
  if (
    item?.type !== "on-database" ||
    isTranscriptionPending(item.transcriptionStatus) ||
    item.text === text
  ) {
    return state;
  }
  exec({ type: "update-clip-text", clipId: item.databaseId, text });
  return {
    ...state,
    items: state.items.map((clip) =>
      clip === item ? { ...item, text } : clip
    ),
  };
};

export const handleToggleZoomForClip = (
  state: State,
  action: ActionOf<"toggle-zoom-for-clip">,
  exec: Exec
): State => {
  const item = state.items.find((c) => c.frontendId === action.clipId);

  // Only a persisted clip can be zoomed: the write needs a database id,
  // and the eligibility rule reads the clip's recorded scene.
  if (
    !item ||
    item.type !== "on-database" ||
    !canZoomClip(effectiveClipScene(item), item.layers ?? [])
  ) {
    return state;
  }

  const newZoomType: ClipZoomType =
    item.zoomType === "none" ? "subtle" : "none";

  exec({
    type: "update-zoom",
    clipId: item.databaseId,
    zoomType: newZoomType,
  });

  return {
    ...state,
    items: state.items.map((c) =>
      c.frontendId === action.clipId && c.type === "on-database"
        ? { ...c, zoomType: newZoomType }
        : c
    ),
  };
};

/** Fire the reorder write for a saved Clip or Chapter. */
const execReorder = (
  item: Item,
  direction: ActionOf<"move-clip">["direction"],
  exec: Exec
) => {
  if (item.type === "on-database") {
    exec({ type: "reorder-clip", clipId: item.databaseId, direction });
  } else if (item.type === "chapter-on-database") {
    exec({ type: "reorder-chapter", chapterId: item.databaseId, direction });
  }
};

const timelineKeyType = (item: Item): TimelineKey["type"] => {
  if (item.type === "clip-mockup") return "clipMockup";
  if (
    item.type === "chapter-on-database" ||
    item.type === "chapter-optimistically-added"
  ) {
    return "chapter";
  }
  return "clip";
};

const itemsWithChapterStepped = (
  items: readonly Item[],
  chapterId: Item["frontendId"],
  direction: ActionOf<"move-clip">["direction"]
): Item[] | null => {
  const orders = generateNKeysBetween(null, null, items.length);
  const keyed = items.flatMap((item, i) => {
    const order = orders[i];
    return order === undefined ? [] : [{ item, order }];
  });
  const keys: TimelineKey[] = keyed.map(({ item, order }) => ({
    type: timelineKeyType(item),
    id: item.frontendId,
    order,
  }));
  const rekeyed = chapterStepped(keys, chapterId, direction);
  if (rekeyed === null) return null;
  const orderById = new Map(rekeyed.map((key) => [key.id, key.order]));
  return keyed
    .map(({ item, order }) => ({
      item,
      order: orderById.get(item.frontendId) ?? order,
    }))
    .toSorted((a, b) => compareOrderStrings(a.order, b.order))
    .map(({ item }) => item);
};

const itemsWithOneSwapped = (
  items: readonly Item[],
  index: number,
  direction: ActionOf<"move-clip">["direction"]
): Item[] | null => {
  const targetIndex = direction === "up" ? index - 1 : index + 1;
  const item = items[index];
  const target = items[targetIndex];
  if (item === undefined || target === undefined) return null;
  return items.map((each, i) =>
    i === index ? target : i === targetIndex ? item : each
  );
};

const isOnServerTimeline = (item: Item): boolean =>
  (item.type === "on-database" || item.type === "clip-mockup"
    ? !item.shouldArchive
    : false) || item.type === "chapter-on-database";

export const itemsWithClipMockupStepped = (
  items: readonly Item[],
  index: number,
  direction: ActionOf<"move-clip">["direction"]
): Item[] | null => {
  const item = items[index];
  const target =
    direction === "up"
      ? items.slice(0, index).findLastIndex(isOnServerTimeline)
      : items.findIndex((each, i) => i > index && isOnServerTimeline(each));
  if (item === undefined || target === -1) return null;
  const rest = items.filter((_, i) => i !== index);
  return [...rest.slice(0, target), item, ...rest.slice(target)];
};

export const handleMoveClip = (
  state: State,
  action: ActionOf<"move-clip">,
  exec: Exec
): State => {
  const clipIndex = state.items.findIndex(
    (c) => c.frontendId === action.clipId
  );
  const item = state.items[clipIndex];
  if (item === undefined) {
    return state;
  }

  if (item.type === "clip-mockup") {
    const stepped = itemsWithClipMockupStepped(
      state.items,
      clipIndex,
      action.direction
    );
    if (stepped === null || item.shouldArchive) return state;
    exec({
      type: "reorder-clip-mockup",
      clipMockupId: item.clipMockupId,
      direction: action.direction,
    });
    return withClipMockupWriteBegun({ ...state, items: stepped });
  }

  const newItems =
    item.type === "chapter-on-database" ||
    item.type === "chapter-optimistically-added"
      ? itemsWithChapterStepped(state.items, item.frontendId, action.direction)
      : itemsWithOneSwapped(state.items, clipIndex, action.direction);
  if (newItems === null) {
    return state;
  }

  execReorder(item, action.direction, exec);

  return { ...state, items: newItems };
};

export const handleEffectClipCreated = (
  state: State,
  action: ActionOf<"effect-clip-created">
): State => ({
  ...state,
  items: state.items.map((item) => {
    if (
      item.frontendId !== action.frontendId ||
      item.type !== "effect-clip-optimistically-added"
    ) {
      return item;
    }
    const onDatabase: ClipOnDatabase = {
      type: "on-database",
      frontendId: item.frontendId,
      databaseId: action.databaseId,
      videoFilename: item.videoFilename,
      sourceStartTime: item.sourceStartTime,
      sourceEndTime: item.sourceEndTime,
      text: item.text,
      transcribedAt: now(),
      transcriptionStatus: "done",
      scene: item.scene,
      profile: item.profile,
      insertionOrder: item.insertionOrder,
      pauseType: item.pauseType,
      // Effect Clips are white noise — never a camera scene, so never
      // zoomable. The field exists; the value can only ever be "none".
      zoomType: "none",
      diagramSnapshotId: null,
      diagramName: null,
      webLinks: [],
    };
    return onDatabase;
  }),
});
