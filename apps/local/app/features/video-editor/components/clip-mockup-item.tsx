import { deepLinkAnchor } from "@/features/entity-links/use-deep-link-focus";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { EntityMenuContent } from "@/features/action-menu/action-menu";
import { timelineItemMenuGroups } from "./timeline-item-menu";
import { cn } from "@/lib/utils";
import { useContextSelector } from "use-context-selector";
import type { ClipMockupOnTimeline } from "../clip-state-reducer";
import { VideoEditorContext } from "../video-editor-context";
import { getItemPercentComplete } from "../playback-progress";
import {
  TimelineItemComments,
  useTimelineItemCommentMenu,
} from "../section-review/timeline-item-comments";

const commentTargetOf = (clipMockup: ClipMockupOnTimeline) =>
  ({ type: "clip-mockup", id: clipMockup.clipMockupId }) as const;

export const ClipMockupItem = (props: {
  clipMockup: ClipMockupOnTimeline;
  position: number;
  timecode: string;
  isFirstItem: boolean;
  isLastItem: boolean;
  onAddChapter: (position: "before" | "after") => void;
}) => {
  const { clipMockup, position } = props;
  const isSelected = useContextSelector(VideoEditorContext, (ctx) =>
    ctx.selectedClipsSet.has(clipMockup.frontendId)
  );
  const isCurrent = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.currentClipId === clipMockup.frontendId
  );
  const percentComplete = useContextSelector(VideoEditorContext, (ctx) =>
    ctx.currentClipId === clipMockup.frontendId
      ? getItemPercentComplete(clipMockup, ctx.currentTimeInClip)
      : 0
  );
  const dispatch = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.dispatch
  );

  return (
    <div className="group relative">
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button
            type="button"
            {...deepLinkAnchor(clipMockup.clipMockupId)}
            data-clip-mockup-position={position}
            className={cn(
              "rounded-md text-left relative overflow-hidden allow-keydown flex w-full border border-dashed border-muted-foreground/40 bg-transparent",
              isSelected && "outline-2 outline-ring bg-muted/60",
              isCurrent && "bg-blue-100 dark:bg-blue-900"
            )}
            onClick={(e) => {
              dispatch({
                type: "click-clip",
                clipId: clipMockup.frontendId,
                ctrlKey: e.ctrlKey,
                shiftKey: e.shiftKey,
              });
            }}
          >
            <div className="flex-shrink-0 relative">
              <img
                src={clipMockup.imageUrl}
                alt={`Clip Mockup ${position}`}
                loading="lazy"
                className="rounded object-cover w-32 aspect-[16/9] object-center opacity-70"
              />
              <div className="absolute top-1 left-1 text-xs px-1.5 py-0.5 rounded bg-black/60 text-white font-mono tabular-nums">
                {position}
              </div>
            </div>
            <div className="relative flex-1 flex flex-col min-w-0 p-3">
              {isCurrent && (
                <div
                  aria-hidden
                  data-testid="clip-mockup-progress"
                  className="absolute top-0 left-0 h-full z-0 bg-blue-300/50 dark:bg-blue-700 rounded"
                  style={{ width: `${percentComplete * 100}%` }}
                />
              )}
              <span className="relative z-10 text-sm leading-6 italic text-muted-foreground whitespace-pre-wrap">
                {clipMockup.line}
              </span>
              <span className="relative z-10 mt-1 text-[11px] font-mono text-muted-foreground">
                <span className="tabular-nums">{props.timecode}</span> · Clip
                Mockup
                {clipMockup.voiceStatus === "pending" && (
                  <span className="text-sky-600 dark:text-sky-300">
                    {" "}
                    · voice pending
                  </span>
                )}
                {clipMockup.voiceStatus === "failed" && (
                  <span
                    className="text-red-600 dark:text-red-400"
                    title={clipMockup.voiceError ?? undefined}
                  >
                    {" "}
                    · voice failed
                  </span>
                )}
              </span>
            </div>
          </button>
        </ContextMenuTrigger>
        <ClipMockupMenuContent
          clipMockup={clipMockup}
          isFirstItem={props.isFirstItem}
          isLastItem={props.isLastItem}
          onAddChapter={props.onAddChapter}
        />
      </ContextMenu>
      <TimelineItemComments target={commentTargetOf(clipMockup)} />
    </div>
  );
};

const ClipMockupMenuContent = (props: {
  clipMockup: ClipMockupOnTimeline;
  isFirstItem: boolean;
  isLastItem: boolean;
  onAddChapter: (position: "before" | "after") => void;
}) => {
  const { clipMockup } = props;
  const videoId = useContextSelector(VideoEditorContext, (ctx) => ctx.videoId);
  const dispatch = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.dispatch
  );
  const onMoveClip = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.onMoveClip
  );
  const onSetInsertionPoint = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.onSetInsertionPoint
  );
  const comments = useTimelineItemCommentMenu(commentTargetOf(clipMockup));

  return (
    <EntityMenuContent
      menu="context"
      onCloseAutoFocus={comments.onCloseAutoFocus}
      entity={{ type: "clip-mockup", id: clipMockup.clipMockupId, videoId }}
      groups={timelineItemMenuGroups({
        comments: comments.items,
        onInsert: (position) =>
          onSetInsertionPoint(position, clipMockup.frontendId),
        onAddChapter: props.onAddChapter,
        move: {
          onMove: (direction) => onMoveClip(clipMockup.frontendId, direction),
          isFirstItem: props.isFirstItem,
          isLastItem: props.isLastItem,
        },
        delete: {
          shortcut: "Del",
          onSelect: () =>
            dispatch({ type: "delete-clip", clipId: clipMockup.frontendId }),
        },
      })}
    />
  );
};
