import { isTranscriptionPending } from "@/features/videos/transcription-status";
import {
  Loader2,
  CircleDotIcon,
  AlertTriangleIcon,
  Trash2Icon,
  ArchiveIcon,
  Undo2Icon,
  PinIcon,
  Link2Icon,
} from "lucide-react";
import { useContextSelector } from "use-context-selector";
import { VideoEditorContext } from "../video-editor-context";
import type { SessionPanelData } from "../video-editor-selectors";
import type {
  ClipMockupOnTimeline,
  ClipOptimisticallyAdded,
  ClipOnDatabase,
} from "../clip-state-reducer";
import { cn } from "@/lib/utils";
import { RECORDING_SESSION_PANELS_ID } from "../constants";
import { formatDuration } from "@/lib/format-duration";
import { useSessionPanelReducer } from "../hooks/use-session-panel-reducer";
import {
  selectElapsedSeconds,
  selectFocusIndicator,
  type sessionPanelReducer,
} from "../session-panel-reducer";

type FocusIndicatorDisplay = {
  Icon: typeof PinIcon;
  label: string;
  title: string;
  color: string;
};

const FOCUS_INDICATORS: Record<
  sessionPanelReducer.FocusIndicator | "none",
  FocusIndicatorDisplay | null
> = {
  "diagram-focused": {
    Icon: PinIcon,
    label: "Diagram focused",
    title: "Diagram is focused — a snapshot will be pinned when this clip ends",
    color: "text-emerald-600 dark:text-emerald-400",
  },
  "url-focused": {
    Icon: Link2Icon,
    label: "URL focused",
    title: "A browser URL is focused — on-screen links will be captured",
    color: "text-emerald-600 dark:text-emerald-400",
  },
  "diagram-not-focused": {
    Icon: PinIcon,
    label: "Diagram not focused",
    title:
      "Diagram is not focused — focus it before the clip ends to pin a snapshot",
    color: "text-muted-foreground",
  },
  none: null,
};

/**
 * Renders a single pending clip row within a session panel.
 * Shows appropriate icon and label based on clip/session state:
 * - "Detecting silence..." with spinner while recording
 * - "Processing..." with spinner after recording stops
 * - "No clip found" with warning icon when orphaned
 */
const PendingClipRow = ({
  clip,
  isRecording,
  onDelete,
}: {
  clip: ClipOptimisticallyAdded;
  isRecording: boolean;
  onDelete: () => void;
}) => {
  const isOrphaned = clip.isOrphaned === true;

  return (
    <div
      className={cn(
        "flex items-center gap-3 px-3 py-2 rounded text-sm",
        isOrphaned ? "bg-amber-100 dark:bg-amber-950/30" : "bg-card/50"
      )}
    >
      {isOrphaned ? (
        <AlertTriangleIcon className="size-4 text-amber-500 shrink-0" />
      ) : (
        <Loader2 className="size-4 animate-spin text-blue-400 shrink-0" />
      )}
      <span
        className={cn(
          "flex-1",
          isOrphaned
            ? "text-amber-700 dark:text-amber-300"
            : "text-muted-foreground"
        )}
      >
        {isOrphaned
          ? "No clip found"
          : isRecording
            ? "Detecting silence..."
            : "Processing..."}
      </span>
      <span className="text-[10px] text-muted-foreground">
        #{clip.insertionOrder} · {clip.scene} / {clip.profile}
      </span>
      <button
        onClick={onDelete}
        className="text-muted-foreground hover:text-red-400 p-1 rounded hover:bg-muted/50 transition-colors"
        title="Delete clip"
      >
        <Trash2Icon className="size-3.5" />
      </button>
    </div>
  );
};

/**
 * Renders a single archived clip row.
 * Shows transcript text for resolved (ClipOnDatabase) clips,
 * or "Awaiting clip..." for unresolved (ClipOptimisticallyAdded) clips.
 */
const ArchivedClipRow = ({
  clip,
  onRestore,
}: {
  clip: ClipOptimisticallyAdded | ClipOnDatabase;
  onRestore: () => void;
}) => {
  const isResolved = clip.type === "on-database";
  const isOrphaned =
    clip.type === "optimistically-added" && clip.isOrphaned === true;

  return (
    <div
      className={cn(
        "flex items-center gap-3 px-3 py-2 rounded text-sm",
        isOrphaned
          ? "bg-amber-50 dark:bg-amber-950/20"
          : "bg-red-50 dark:bg-red-950/10"
      )}
    >
      {isOrphaned ? (
        <AlertTriangleIcon className="size-3.5 text-amber-500/50 shrink-0" />
      ) : (
        <ArchiveIcon className="size-3.5 text-red-400/50 shrink-0" />
      )}
      <span
        className={cn(
          "flex-1",
          isOrphaned
            ? "text-amber-700 dark:text-amber-300/70"
            : "line-through " +
                (isResolved
                  ? "text-muted-foreground"
                  : "text-muted-foreground/70")
        )}
      >
        {isOrphaned
          ? "No clip found"
          : isResolved
            ? clip.text ||
              (clip.transcriptionStatus === "failed"
                ? "Transcription failed"
                : isTranscriptionPending(clip.transcriptionStatus)
                  ? "Transcribing..."
                  : "No transcript")
            : "Awaiting clip..."}
      </span>
      <span className="text-[10px] text-muted-foreground/70">
        #{clip.insertionOrder ?? "?"}
      </span>
      {!isOrphaned && (
        <button
          onClick={onRestore}
          className="text-muted-foreground hover:text-green-400 p-1 rounded hover:bg-muted/50 transition-colors"
          title="Restore clip"
        >
          <Undo2Icon className="size-3.5" />
        </button>
      )}
    </div>
  );
};

const ArchivedClipMockupRow = ({
  clipMockup,
  onRestore,
}: {
  clipMockup: ClipMockupOnTimeline;
  onRestore: () => void;
}) => (
  <div className="flex items-center gap-3 px-3 py-2 rounded text-sm bg-red-50 dark:bg-red-950/10">
    <ArchiveIcon className="size-3.5 text-red-400/50 shrink-0" />
    <span className="flex-1 line-through italic text-muted-foreground">
      {clipMockup.line}
    </span>
    <span className="text-[10px] text-muted-foreground/70">Clip Mockup</span>
    <button
      onClick={onRestore}
      className="text-muted-foreground hover:text-green-400 p-1 rounded hover:bg-muted/50 transition-colors"
      title="Restore Clip Mockup"
    >
      <Undo2Icon className="size-3.5" />
    </button>
  </div>
);

/**
 * Renders a single session panel with header, pending clips, and archived sub-section.
 */
export const SessionPanel = ({ panel }: { panel: SessionPanelData }) => {
  const dispatch = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.dispatch
  );
  const onRestoreClip = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.onRestoreClip
  );
  const onPermanentlyRemoveArchived = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.onPermanentlyRemoveArchived
  );
  const isTeleprompterConnected = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.isTeleprompterConnected
  );

  const sessionState = useSessionPanelReducer(panel);
  const elapsedSeconds = selectElapsedSeconds(sessionState);
  const focusIndicator =
    FOCUS_INDICATORS[selectFocusIndicator(sessionState) ?? "none"];

  const archivedCount =
    panel.archivedClips.length + panel.archivedClipMockups.length;
  const hasArchived = archivedCount > 0;

  return (
    <div
      data-session-recording={panel.isRecording ? "true" : undefined}
      className="rounded-lg border border-border overflow-hidden"
    >
      {/* Header */}
      <div className="bg-card/80 px-4 py-2.5 flex items-center gap-3">
        <span className="text-sm font-medium text-card-foreground">
          {panel.label ?? `Session ${panel.displayNumber}`}
        </span>
        {panel.isRecording && (
          <span className="flex items-center gap-1.5 text-xs text-red-400">
            {/*
              The badge stays while the teleprompter is connected — it says
              *which* session is live, which nothing else does — but it stops
              pulsing. A blinking dot is what pulls your eye back to a screen
              you're deliberately not looking at.
            */}
            <CircleDotIcon
              className={cn(
                "size-3",
                !isTeleprompterConnected && "animate-pulse"
              )}
            />
            Recording
            <span className="font-mono tabular-nums">
              {formatDuration(elapsedSeconds)}
            </span>
          </span>
        )}
        {focusIndicator && (
          <span
            className={cn(
              "ml-auto flex items-center gap-1.5 text-xs",
              focusIndicator.color
            )}
            title={focusIndicator.title}
          >
            <focusIndicator.Icon className="size-3" />
            {focusIndicator.label}
          </span>
        )}
      </div>

      {/* Pending clips */}
      {panel.pendingClips.length > 0 && (
        <div className="p-2 space-y-1.5">
          {panel.pendingClips.map((clip) => (
            <PendingClipRow
              key={clip.frontendId}
              clip={clip}
              isRecording={panel.isRecording}
              onDelete={() =>
                dispatch({
                  type: "delete-clip",
                  clipId: clip.frontendId,
                })
              }
            />
          ))}
        </div>
      )}

      {/* Archived sub-section — always visible when items exist */}
      {hasArchived && (
        <div className="border-t border-border/50">
          <div className="px-4 py-2 bg-red-50 dark:bg-red-950/20 flex items-center justify-between">
            <span className="text-xs text-red-600 dark:text-red-300/70">
              {archivedCount} to clear
            </span>
            <button
              onClick={() => onPermanentlyRemoveArchived(panel.sessionId)}
              className="text-xs text-red-500 hover:text-red-600 dark:text-red-400/70 dark:hover:text-red-300 transition-colors"
            >
              Clear all
            </button>
          </div>
          <div className="p-2 space-y-1">
            {panel.archivedClips.map((clip) => (
              <ArchivedClipRow
                key={clip.frontendId}
                clip={clip}
                onRestore={() => onRestoreClip(clip.frontendId)}
              />
            ))}
            {panel.archivedClipMockups.map((clipMockup) => (
              <ArchivedClipMockupRow
                key={clipMockup.frontendId}
                clipMockup={clipMockup}
                onRestore={() => onRestoreClip(clipMockup.frontendId)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * RecordingSessionPanel renders per-session panels below the main timeline.
 * Each panel shows pending optimistic clips with their current state,
 * and an archived sub-section for deleted clips.
 * Panels disappear when they have no remaining pending or archived clips.
 */
export const RecordingSessionPanels = () => {
  const sessionPanels = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.sessionPanels
  );

  if (sessionPanels.length === 0) return null;

  return (
    <div id={RECORDING_SESSION_PANELS_ID} className="space-y-3">
      {sessionPanels.map((panel) => (
        <SessionPanel key={panel.sessionId} panel={panel} />
      ))}
    </div>
  );
};
