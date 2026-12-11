import { deepLinkAnchor } from "@/features/entity-links/use-deep-link-focus";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { EntityMenuContent } from "@/features/action-menu/action-menu";
import { timelineItemMenuGroups } from "./timeline-item-menu";
import { cn } from "@/lib/utils";
import { useContextSelector } from "use-context-selector";
import type { ClipMockupOnTimeline } from "../clip-state-reducer";
import { VideoEditorContext } from "../video-editor-context";

export const ClipMockupItem = (props: {
  clipMockup: ClipMockupOnTimeline;
  position: number;
  isFirstItem: boolean;
  isLastItem: boolean;
}) => {
  const { clipMockup, position } = props;
  const isSelected = useContextSelector(VideoEditorContext, (ctx) =>
    ctx.selectedClipsSet.has(clipMockup.frontendId)
  );
  const isCurrent = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.currentClipId === clipMockup.frontendId
  );
  const dispatch = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.dispatch
  );

  return (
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
          <div className="flex-1 flex flex-col min-w-0 p-3">
            <span className="text-sm leading-6 italic text-muted-foreground whitespace-pre-wrap">
              {clipMockup.line}
            </span>
            <span className="mt-1 text-[11px] font-mono text-muted-foreground">
              Clip Mockup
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
      />
    </ContextMenu>
  );
};

const ClipMockupMenuContent = (props: {
  clipMockup: ClipMockupOnTimeline;
  isFirstItem: boolean;
  isLastItem: boolean;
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

  return (
    <EntityMenuContent
      menu="context"
      entity={{ type: "clip-mockup", id: clipMockup.clipMockupId, videoId }}
      groups={timelineItemMenuGroups({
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
