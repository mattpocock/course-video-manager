import { formatDuration } from "@/lib/format-duration";
import { withBranch } from "@/features/branch-bar/branch-param";
import type {
  Clip,
  ClipOnDatabase,
  ClipOptimisticallyAdded,
  Chapter,
  ClipMockupOnTimeline,
  FrontendId,
  FrontendInsertionPoint,
  RecordingSession,
  SessionId,
  TimelineItem,
} from "./clip-state-reducer";
import { anchorIdOf } from "@/services/clip-service";
import { calculateTextSimilarity, isClip, isChapter } from "./clip-utils";
import { itemSeconds } from "./run-times";
import type { ClipComputedProps } from "./types";

export const DANGEROUS_TEXT_SIMILARITY_THRESHOLD = 40;

// ---------------------------------------------------------------------------
// Top-level selectors (from video-editor.tsx)
// ---------------------------------------------------------------------------

/**
 * Returns items for the main timeline — on-database clips and chapters.
 * Excludes all optimistic clips and any items with shouldArchive.
 */
export const getTimelineItems = (items: TimelineItem[]): TimelineItem[] => {
  return items.filter((item) => {
    if (item.type === "optimistically-added") return false;
    if (item.type === "on-database" && item.shouldArchive) return false;
    if (item.type === "chapter-optimistically-added" && item.shouldArchive) {
      return false;
    }
    if (item.type === "clip-mockup" && item.shouldArchive) return false;
    return true;
  });
};

export const DELETED_CLIPS_SESSION_ID = "__deleted__" as SessionId;

export type SessionPanelData = {
  sessionId: SessionId;
  displayNumber: number;
  isRecording: boolean;
  startedAt: number;
  pendingClips: ClipOptimisticallyAdded[];
  archivedClips: (ClipOptimisticallyAdded | ClipOnDatabase)[];
  archivedClipMockups: ClipMockupOnTimeline[];
  label?: string;
};

/**
 * Derives session panel data from sessions and items.
 * Groups pending (non-archived) optimistic clips and archived clips by session ID.
 * Includes sessions that are actively recording (even with no clips) or have
 * at least one pending or archived clip. Sorted by display number (oldest first).
 */
export const getSessionPanels = (
  items: TimelineItem[],
  sessions: RecordingSession[]
): SessionPanelData[] => {
  const pendingBySession = new Map<SessionId, ClipOptimisticallyAdded[]>();
  const archivedBySession = new Map<
    SessionId,
    (ClipOptimisticallyAdded | ClipOnDatabase)[]
  >();

  for (const item of items) {
    if (item.type === "optimistically-added") {
      if (item.shouldArchive || item.isOrphaned) {
        const clips = archivedBySession.get(item.sessionId) ?? [];
        clips.push(item);
        archivedBySession.set(item.sessionId, clips);
      } else {
        const clips = pendingBySession.get(item.sessionId) ?? [];
        clips.push(item);
        pendingBySession.set(item.sessionId, clips);
      }
    } else if (item.type === "on-database" && item.shouldArchive) {
      const key = item.sessionId ?? DELETED_CLIPS_SESSION_ID;
      const clips = archivedBySession.get(key) ?? [];
      clips.push(item);
      archivedBySession.set(key, clips);
    }
  }

  const newestFirst = (
    a: { insertionOrder: number | null },
    b: { insertionOrder: number | null }
  ) => (b.insertionOrder ?? 0) - (a.insertionOrder ?? 0);

  const panels: SessionPanelData[] = sessions
    .filter(
      (session) =>
        session.status === "recording" ||
        session.status === "polling" ||
        pendingBySession.has(session.id) ||
        archivedBySession.has(session.id)
    )
    .map((session) => ({
      sessionId: session.id,
      displayNumber: session.displayNumber,
      isRecording: session.status === "recording",
      startedAt: session.startedAt,
      pendingClips: (pendingBySession.get(session.id) ?? []).sort(newestFirst),
      archivedClips: (archivedBySession.get(session.id) ?? []).sort(
        newestFirst
      ),
      archivedClipMockups: [],
    }))
    .sort((a, b) => b.displayNumber - a.displayNumber);

  const deletedClips = archivedBySession.get(DELETED_CLIPS_SESSION_ID) ?? [];
  const deletedClipMockups = items.filter(
    (item): item is ClipMockupOnTimeline =>
      item.type === "clip-mockup" && item.shouldArchive === true
  );
  if (deletedClips.length > 0 || deletedClipMockups.length > 0) {
    panels.unshift({
      sessionId: DELETED_CLIPS_SESSION_ID,
      displayNumber: 0,
      isRecording: false,
      startedAt: 0,
      pendingClips: [],
      archivedClips: deletedClips.sort(newestFirst),
      archivedClipMockups: deletedClipMockups,
      label: "Deleted clips",
    });
  }

  return panels;
};

/**
 * How many clips every Recording Session's "Clear all" would clear together:
 * the archived and orphaned clips across all session panels. Zero means the
 * clear-all-sessions button has nothing to do and is hidden.
 */
export const countClipsToClear = (panels: SessionPanelData[]): number =>
  panels.reduce(
    (total, panel) =>
      total + panel.archivedClips.length + panel.archivedClipMockups.length,
    0
  );

export const getClips = (items: TimelineItem[]): Clip[] => {
  return items.filter(isClip);
};

export const getCurrentClipIndex = (
  clips: Clip[],
  currentClipId: FrontendId | undefined
): number => {
  return clips.findIndex((clip) => clip.frontendId === currentClipId);
};

export const getNextClip = (
  clips: Clip[],
  currentClipId: FrontendId | undefined
): Clip | undefined => {
  const index = getCurrentClipIndex(clips, currentClipId);
  return clips[index + 1];
};

export const getSelectedClipId = (
  selectedClipsSet: Set<FrontendId>
): FrontendId | undefined => {
  return Array.from(selectedClipsSet)[0];
};

const getNextClipOnTimeline = (
  items: readonly TimelineItem[],
  currentClipId: FrontendId | undefined
): Clip | undefined => {
  const index = items.findIndex((item) => item.frontendId === currentClipId);
  return items.slice(index + 1).find(isClip);
};

export const getClipsToAggressivelyPreload = (
  currentClipId: FrontendId | undefined,
  items: readonly TimelineItem[],
  selectedClipsSet: Set<FrontendId>
): FrontendId[] => {
  const nextClip = getNextClipOnTimeline(items, currentClipId);
  const selectedClipId = getSelectedClipId(selectedClipsSet);

  return [currentClipId, nextClip?.frontendId, selectedClipId].filter(
    (id) => id !== undefined
  ) as FrontendId[];
};

export const getShowVideoPlayer = (
  runningState: "playing" | "paused",
  hasLiveMediaStream: boolean
): boolean => {
  if (runningState === "playing") return true;
  // When paused with no live stream, show the video player so the user
  // can see the paused frame of the clip
  if (!hasLiveMediaStream) return true;
  return false;
};

export const getShowLiveStream = (
  hasLiveMediaStream: boolean,
  runningState: "playing" | "paused"
): boolean => {
  return hasLiveMediaStream && runningState === "paused";
};

export const getShowLastFrame = (showLastFrameOfVideo: boolean): boolean => {
  return showLastFrameOfVideo;
};

export const getShownItemAbove = (
  items: TimelineItem[],
  allItems: TimelineItem[],
  id: FrontendId
): FrontendId | null => {
  const shown = new Set(items.map((item) => item.frontendId));
  if (shown.has(id)) return null;
  return (
    throughAnchor(allItems, id).findLast((item) => shown.has(item.frontendId))
      ?.frontendId ?? null
  );
};

const throughAnchor = (
  items: TimelineItem[],
  anchorId: FrontendId
): TimelineItem[] =>
  items.slice(0, items.findIndex((item) => item.frontendId === anchorId) + 1);

export const getDatabaseClipBeforeInsertionPoint = (
  items: TimelineItem[],
  insertionPoint: FrontendInsertionPoint
): ClipOnDatabase | undefined => {
  if (insertionPoint.type === "start") {
    return undefined;
  }

  const clips = getClips(items);

  if (insertionPoint.type === "end") {
    return clips.findLast((clip) => clip.type === "on-database");
  }

  if (insertionPoint.type === "after-clip-mockup") {
    return throughAnchor(items, insertionPoint.frontendClipMockupId).findLast(
      (item) => item.type === "on-database"
    );
  }

  if (insertionPoint.type === "after-clip") {
    return clips.find(
      (clip) =>
        clip.frontendId === insertionPoint.frontendClipId &&
        clip.type === "on-database"
    ) as ClipOnDatabase | undefined;
  }

  if (insertionPoint.type === "after-chapter") {
    const sectionIndex = items.findIndex(
      (item) =>
        item.frontendId === insertionPoint.frontendChapterId && isChapter(item)
    );
    if (sectionIndex === -1) return undefined;

    const itemsBefore = items.slice(0, sectionIndex);
    return itemsBefore.findLast(
      (item): item is ClipOnDatabase =>
        isClip(item) && item.type === "on-database"
    );
  }

  return undefined;
};

export const getCurrentClip = (
  clips: Clip[],
  currentClipId: FrontendId | undefined
): Clip | undefined => {
  return clips.find((clip) => clip.frontendId === currentClipId);
};

export const getAllClipsHaveSilenceDetected = (clips: Clip[]): boolean => {
  return clips.every((clip) => clip.type === "on-database");
};

export const getAllClipsHaveText = (clips: Clip[]): boolean => {
  return clips.every((clip) => clip.type === "on-database" && clip.text);
};

/**
 * Every Clip a re-transcribe can actually be asked for — the ones that already
 * have a database row. An optimistically-added Clip is still being written, so
 * the transcribe endpoint has no id to name it by; asking for it would fail the
 * whole batch.
 */
export const getRetranscribableClipIds = (clips: Clip[]): FrontendId[] => {
  return clips
    .filter((clip) => clip.type === "on-database")
    .map((clip) => clip.frontendId);
};

export const getClipComputedProps = (
  items: readonly TimelineItem[]
): ClipComputedProps => {
  let timecode = 0;
  const map: ClipComputedProps = new Map();

  items.forEach((item, index) => {
    if (isChapter(item)) return;
    if (item.type === "optimistically-added") {
      map.set(item.frontendId, { timecode: "", nextLevenshtein: 0 });
      return;
    }

    const nextClip = isClip(item)
      ? items.slice(index + 1).find(isClip)
      : undefined;
    const nextLevenshtein =
      isClip(item) && nextClip?.type === "on-database" && nextClip.text
        ? calculateTextSimilarity(item.text, nextClip.text)
        : 0;

    map.set(item.frontendId, {
      timecode: formatDuration(timecode),
      nextLevenshtein,
    });
    timecode += itemSeconds(item);
  });

  return map;
};

export const getAreAnyClipsDangerous = (clips: Clip[]): boolean => {
  const computedProps = getClipComputedProps(clips);
  return clips.some((clip) => {
    if (clip.type !== "on-database") return false;
    const props = computedProps.get(clip.frontendId);
    return props && props.nextLevenshtein > DANGEROUS_TEXT_SIMILARITY_THRESHOLD;
  });
};

// ---------------------------------------------------------------------------
// Per-clip selectors (from clip-item.tsx)
// ---------------------------------------------------------------------------

/**
 * A Clip shown 9:16: an OBS Clip filmed in the `TikTok`/`Portrait` profile,
 * or a CVM-recorder Clip whose Recording Session was filmed as a Short.
 */
export const getIsClipPortrait = (clip: Clip): boolean => {
  return (
    clip.type === "on-database" &&
    (clip.profile === "TikTok" ||
      clip.profile === "Portrait" ||
      clip.recordingSession?.format === "short")
  );
};

export const getIsClipDangerous = (
  clip: Clip,
  clipComputedProps: ClipComputedProps
): boolean => {
  if (clip.type !== "on-database") return false;
  const props = clipComputedProps.get(clip.frontendId);
  return (
    props !== undefined &&
    props.nextLevenshtein > DANGEROUS_TEXT_SIMILARITY_THRESHOLD
  );
};

// ---------------------------------------------------------------------------
// Panel selectors (from video-player-panel.tsx)
// ---------------------------------------------------------------------------

export const getLastTranscribedClipId = (clips: Clip[]): FrontendId | null => {
  const clipsWithText = clips.filter(
    (clip) => clip.type === "on-database" && clip.text
  );
  return clipsWithText.length > 0
    ? clipsWithText[clipsWithText.length - 1]!.frontendId
    : null;
};

export const getChapters = (items: TimelineItem[]): Chapter[] => {
  return items.filter(isChapter);
};

export const getChapterForClip = (
  items: TimelineItem[],
  clipId: FrontendId
): Chapter | undefined => {
  const clipIndex = items.findIndex((item) => item.frontendId === clipId);
  if (clipIndex === -1) return undefined;
  for (let i = clipIndex - 1; i >= 0; i--) {
    const item = items[i]!;
    if (isChapter(item)) return item;
  }
  return undefined;
};

export const getHasSections = (items: TimelineItem[]): boolean => {
  return getChapters(items).length > 0;
};

export const getClipMockupPositions = (
  items: readonly TimelineItem[]
): Map<FrontendId, number> => {
  const positions = new Map<FrontendId, number>();
  for (const item of items) {
    if (item.type === "clip-mockup") {
      positions.set(item.frontendId, positions.size + 1);
    }
  }
  return positions;
};

export const getVisibleTimelineItems = (
  items: readonly TimelineItem[],
  collapsed: Readonly<Record<string, boolean>>
): TimelineItem[] => {
  let folded = false;
  return items.filter((item) => {
    if (isChapter(item)) {
      folded = collapsed[String(item.frontendId)] ?? false;
      return true;
    }
    return !folded;
  });
};

export const getCurrentClipMockup = (
  items: readonly TimelineItem[],
  currentClipId: FrontendId | undefined
): { mockup: ClipMockupOnTimeline; position: number } | undefined => {
  if (currentClipId === undefined) return undefined;
  let position = 0;
  for (const item of items) {
    if (item.type !== "clip-mockup") continue;
    position++;
    if (item.frontendId === currentClipId) return { mockup: item, position };
  }
  return undefined;
};

export const getHasPlayableItems = (items: readonly TimelineItem[]): boolean =>
  items.some((item) => item.type === "clip-mockup" || isClip(item));

export const getSelectedClipMockup = (
  items: readonly TimelineItem[],
  selectedClipsSet: ReadonlySet<FrontendId>
): ClipMockupOnTimeline | undefined => {
  const selectedId = Array.from(selectedClipsSet).pop();
  const selected = items.find((item) => item.frontendId === selectedId);
  return selected?.type === "clip-mockup" ? selected : undefined;
};

export const getBackButtonUrl = (
  repoId: string | null,
  lessonId: string | null,
  format: string,
  branchParam: string | null = null
): string => {
  if (repoId && lessonId)
    return `${withBranch(`/courses/${repoId}`, branchParam)}#${lessonId}`;
  return format === "short" ? "/shorts" : "/videos";
};

/**
 * The pulsing red signal over the live preview.
 *
 * Recording alone isn't enough: a connected teleprompter takes over reporting
 * the take (`capture-indicator.tsx` mirrors the editor's badge verbatim), and
 * the glass is what you're looking at while filming. Leaving the signal up
 * would only put something blinking on a screen you aren't watching.
 */
export const getShowRecordingSignal = (
  isRecordingActive: boolean,
  isTeleprompterConnected: boolean
): boolean => {
  return isRecordingActive && !isTeleprompterConnected;
};

// ---------------------------------------------------------------------------
// Suggestions
// ---------------------------------------------------------------------------

/**
 * The transcripts of every Clip before the Insertion Point, oldest first: the
 * Video so far, ending where the author is, which is where the next Clip
 * lands. Only Clips with text count, so an Optimistic Clip never does. Pass
 * the timeline's items (archived ones already left out).
 */
export const getClipTranscriptsBeforeInsertionPoint = (
  items: TimelineItem[],
  insertionPoint: FrontendInsertionPoint
): string[] => {
  const indexOf = (id: FrontendId) => {
    const index = items.findIndex((item) => item.frontendId === id);
    return index === -1 ? items.length : index + 1;
  };
  const end =
    insertionPoint.type === "start"
      ? 0
      : insertionPoint.type === "end"
        ? items.length
        : indexOf(anchorIdOf(insertionPoint));

  return items
    .slice(0, end)
    .filter(
      (item): item is ClipOnDatabase =>
        item.type === "on-database" && item.text.trim().length > 0
    )
    .map((clip) => clip.text.trim());
};

/**
 * Every Clip whose transcript has arrived, by id. The Suggestions tab asks
 * again when an id appears here that wasn't there before: a new Clip's
 * transcript, wherever in the Video it was filmed.
 */
export const getTranscribedClipIds = (items: TimelineItem[]): FrontendId[] =>
  items
    .filter(
      (item): item is ClipOnDatabase =>
        item.type === "on-database" && item.transcriptionStatus === "done"
    )
    .map((clip) => clip.frontendId);

export const getTranscribedClips = (
  items: TimelineItem[]
): { id: string; text: string }[] =>
  items
    .filter(
      (item): item is ClipOnDatabase =>
        item.type === "on-database" && item.transcriptionStatus === "done"
    )
    .map((clip) => ({ id: clip.databaseId, text: clip.text.trim() }));

/**
 * Where a Steer belongs: the item just before the Insertion Point (`null` at
 * the start of the Video), and every Clip with the item just before it.
 * Clip Mockups are looked past: a Steer belongs to the Clip or Chapter above
 * them. `items` are the timeline's, archived ones left out.
 */
export const getSteerAnchors = (
  items: TimelineItem[],
  insertionPoint: FrontendInsertionPoint
): {
  insertionAnchor: string | null;
  previousItems: Record<string, string | null>;
} => {
  const filmed = items.filter((item) => item.type !== "clip-mockup");
  const previousItems: Record<string, string | null> = {};
  filmed.forEach((item, i) => {
    if (isClip(item))
      previousItems[item.frontendId] = filmed[i - 1]?.frontendId ?? null;
  });
  const insertionAnchor =
    insertionPoint.type === "start"
      ? null
      : insertionPoint.type === "end"
        ? (filmed.at(-1)?.frontendId ?? null)
        : insertionPoint.type === "after-clip-mockup"
          ? (throughAnchor(items, insertionPoint.frontendClipMockupId).findLast(
              (item) => item.type !== "clip-mockup"
            )?.frontendId ?? null)
          : anchorIdOf(insertionPoint);
  return { insertionAnchor, previousItems };
};

export const getClipMockupAfterInsertionPoint = (
  items: TimelineItem[],
  insertionPoint: FrontendInsertionPoint
): ClipMockupOnTimeline | undefined => {
  const from = indexAfterInsertionPoint(items, insertionPoint);
  return items
    .slice(from)
    .find(
      (item): item is ClipMockupOnTimeline =>
        item.type === "clip-mockup" && !item.shouldArchive
    );
};

export const indexAfterInsertionPoint = (
  items: TimelineItem[],
  insertionPoint: FrontendInsertionPoint
): number => {
  switch (insertionPoint.type) {
    case "start":
      return 0;
    case "end":
      return items.findLastIndex((item) => item.type !== "clip-mockup") + 1;
    case "after-clip":
    case "after-chapter":
    case "after-clip-mockup": {
      const anchorId = anchorIdOf(insertionPoint);
      const at = items.findIndex((item) => item.frontendId === anchorId);
      return at === -1 ? items.length : at + 1;
    }
  }
};
