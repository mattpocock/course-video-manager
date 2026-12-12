import type { clipStateReducer } from "./clip-state-reducer";
import type {
  ClipMockupOnTimeline,
  FrontendInsertionPoint,
  TimelineItem,
} from "./clip-state-reducer.types";
import { anchorIdOf } from "@/services/clip-service";
import { insertionPointAfterIndex } from "./insert-at-point";

type State = clipStateReducer.State;
type ClipMockupsRead = Extract<
  clipStateReducer.Action,
  { type: "clip-mockups-read" }
>;

const serverIdOf = (item: TimelineItem): string | null => {
  switch (item.type) {
    case "on-database":
    case "chapter-on-database":
      return item.databaseId;
    case "clip-mockup":
      return item.clipMockupId;
    case "optimistically-added":
    case "chapter-optimistically-added":
    case "effect-clip-optimistically-added":
      return null;
  }
};

const updated = (
  shown: ClipMockupOnTimeline,
  read: ClipMockupOnTimeline
): ClipMockupOnTimeline => {
  const next = { ...read, frontendId: shown.frontendId };
  const unchanged =
    !shown.shouldArchive &&
    next.line === shown.line &&
    next.imageUrl === shown.imageUrl &&
    next.imageMissing === shown.imageMissing &&
    next.voiceStatus === shown.voiceStatus &&
    next.voiceError === shown.voiceError &&
    next.durationSeconds === shown.durationSeconds &&
    next.audioUrl === shown.audioUrl &&
    next.speechStartSeconds === shown.speechStartSeconds;
  return unchanged ? shown : next;
};

const idsIn = (items: readonly TimelineItem[]) =>
  new Set(items.map(serverIdOf).filter((id) => id !== null));

const nextFixedIdAfter = (
  items: readonly TimelineItem[],
  index: number,
  isShared: (item: TimelineItem) => boolean
): string | null => {
  const below = items
    .slice(index + 1)
    .find((item) => item.type !== "clip-mockup" && isShared(item));
  return below ? serverIdOf(below) : null;
};

const chaptersOfNewMockups = (
  read: readonly TimelineItem[],
  isShown: (item: TimelineItem) => boolean
): ReadonlySet<TimelineItem> =>
  new Set(
    read.flatMap((item, index) => {
      if (item.type !== "clip-mockup" || isShown(item)) return [];
      const title = read
        .slice(0, index)
        .findLast((each) => each.type === "chapter-on-database");
      return title && !isShown(title) ? [title] : [];
    })
  );

const placedAsRead = (
  shown: readonly TimelineItem[],
  read: readonly TimelineItem[]
): TimelineItem[] => {
  const readIds = idsIn(read);
  const shownIds = idsIn(shown);
  const isRead = (item: TimelineItem) => readIds.has(serverIdOf(item) ?? "");
  const isShown = (item: TimelineItem) => shownIds.has(serverIdOf(item) ?? "");

  const newChapters = chaptersOfNewMockups(read, isShown);

  return read.reduce<{ placed: TimelineItem[]; above: TimelineItem | null }>(
    ({ placed, above }, item, readIndex) => {
      const indexOf = (target: TimelineItem | null) =>
        target === null
          ? -1
          : placed.findIndex((each) => serverIdOf(each) === serverIdOf(target));
      const at = indexOf(item);
      if (item.type !== "clip-mockup" && !newChapters.has(item)) {
        return { placed, above: at === -1 ? above : item };
      }
      const aboveAt = indexOf(above);
      const isUnderSameItem =
        at > aboveAt && !placed.slice(aboveAt + 1, at).some(isRead);
      const isOverSameItem =
        above?.type !== "clip-mockup" &&
        nextFixedIdAfter(placed, at, isRead) ===
          nextFixedIdAfter(read, readIndex, isShown);
      if (at !== -1 && (isUnderSameItem || isOverSameItem)) {
        return { placed, above: item };
      }
      const others = placed.filter((_, index) => index !== at);
      const target = at !== -1 && at < aboveAt ? aboveAt : aboveAt + 1;
      return {
        placed: [
          ...others.slice(0, target),
          placed[at] ?? item,
          ...others.slice(target),
        ],
        above: item,
      };
    },
    { placed: [...shown], above: null }
  ).placed;
};

const insertionPointWithout = (
  state: State,
  isGone: (item: TimelineItem) => boolean
): FrontendInsertionPoint => {
  const { insertionPoint, items } = state;
  if (insertionPoint.type === "start" || insertionPoint.type === "end") {
    return insertionPoint;
  }
  const anchorId = anchorIdOf(insertionPoint);
  const index = items.findIndex((item) => item.frontendId === anchorId);
  const anchor = items[index];
  if (anchor === undefined || !isGone(anchor)) return insertionPoint;
  const left = items.slice(0, index).filter((item) => !isGone(item));
  return insertionPointAfterIndex(left, left.length - 1);
};

export const handleClipMockupsRead = (
  state: State,
  action: ClipMockupsRead
): State => {
  if ((state.clipMockupWritesPending ?? 0) > 0) return state;

  const readById = new Map(
    action.items.flatMap((item) =>
      item.type === "clip-mockup" ? [[item.clipMockupId, item] as const] : []
    )
  );
  const isGone = (item: TimelineItem) =>
    item.type === "clip-mockup" &&
    !item.shouldArchive &&
    !readById.has(item.clipMockupId);

  const kept = state.items
    .filter((item) => !isGone(item))
    .map((item) => {
      if (item.type !== "clip-mockup") return item;
      const read = readById.get(item.clipMockupId);
      return read ? updated(item, read) : item;
    });
  const items = placedAsRead(kept, action.items);

  const unchanged =
    items.length === state.items.length &&
    items.every((item, index) => item === state.items[index]);
  if (unchanged) return state;

  return {
    ...state,
    items,
    insertionPoint: insertionPointWithout(state, isGone),
  };
};

export const withClipMockupWriteBegun = (state: State): State => ({
  ...state,
  clipMockupWritesPending: (state.clipMockupWritesPending ?? 0) + 1,
});

export const withClipMockupWriteEnded = (state: State): State => ({
  ...state,
  clipMockupWritesPending: Math.max(
    0,
    (state.clipMockupWritesPending ?? 0) - 1
  ),
});
