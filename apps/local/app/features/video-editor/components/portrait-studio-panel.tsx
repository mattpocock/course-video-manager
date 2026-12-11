import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { LivePreviewFrame } from "./live-preview-frame";
import { CvmRecorderControls } from "./cvm-recorder-controls";
import { getHasLivePreview } from "../live-preview";
import { ClipLayersList } from "./clip-layers-list";
import { ClipFramePreviewOverlay } from "./clip-frame-preview-overlay";
import { ActionsDropdown } from "./actions-dropdown";
import { useEditorVideoMenu } from "../editor-video-menu";
import { MissingWordTimingBadge } from "./transcript-word-actions";
import { PreloadableClipManager } from "../preloadable-clip";
import {
  shortOverlaysByClipId,
  withChatCardFaceAreas,
} from "../overlay-preview";
import { clipFaceAreas, clipSource } from "@/packages/clip-source";
import {
  getHasPlayableItems,
  getShowScrubSlider as getShowScrubSliderSelector,
} from "../video-editor-selectors";
import { ClipMockupPlayer } from "./clip-mockup-player";
import { formatDuration } from "@/lib/format-duration";
import { ListPlusIcon, VideoOffIcon } from "lucide-react";
import { useContextSelector } from "use-context-selector";
import { VideoEditorContext } from "../video-editor-context";
import { useState, useCallback, useMemo, type ChangeEvent } from "react";
import { ShortsPostingModal } from "@/features/video-posting/shorts-posting-modal";
import { useCvmRecorderSelector } from "@/features/video-editor/use-cvm-recorder-selector";

export const PortraitStudioPanel = () => {
  const footageNotFound = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.footageNotFound
  );
  const previewGainDb = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.previewGainDb
  );
  const videoTitle = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.videoTitle
  );
  const totalDuration = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.totalDuration
  );
  const showVideoPlayer = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.showVideoPlayer
  );
  const clipsToAggressivelyPreload = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.clipsToAggressivelyPreload
  );
  const clips = useContextSelector(VideoEditorContext, (ctx) => ctx.clips);
  const hasPlayableItems = useContextSelector(VideoEditorContext, (ctx) =>
    getHasPlayableItems(ctx.items)
  );
  const clipIdsPreloaded = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.clipIdsPreloaded
  );
  const runningState = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.runningState
  );
  const currentClipId = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.currentClipId
  );
  const currentClipProfile = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.currentClipProfile
  );
  const videoFormat = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.videoFormat
  );
  const currentClip = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.currentClip
  );
  const scrubSeekTime = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.scrubSeekTime
  );
  const dispatch = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.dispatch
  );
  const onClipFinished = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.onClipFinished
  );
  const onUpdateCurrentTime = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.onUpdateCurrentTime
  );
  const playbackRate = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.playbackRate
  );
  const allClipsHaveSilenceDetected = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.allClipsHaveSilenceDetected
  );
  const videoId = useContextSelector(VideoEditorContext, (ctx) => ctx.videoId);
  const overlaysByClipId = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.overlaysByClipId
  );
  // A Short draws only its Chat Cards and Calls to Action, as its render does,
  // each Chat Card clear of the face in every Clip under it (#2669).
  const shortOverlays = useMemo(
    () =>
      withChatCardFaceAreas(
        shortOverlaysByClipId(overlaysByClipId),
        new Map(
          clips.flatMap((clip) =>
            clip.type === "on-database"
              ? [
                  [
                    clip.databaseId,
                    clipFaceAreas(
                      clipSource(clip, { videoFormat }),
                      clip.zoomType
                    ),
                  ] as const,
                ]
              : []
          )
        )
      ),
    [overlaysByClipId, clips, videoFormat]
  );
  // A Short's live picture is the CVM recorder's 9:16 composite.
  const hasLivePreview = useCvmRecorderSelector(getHasLivePreview);

  const [isPostingModalOpen, setIsPostingModalOpen] = useState(false);
  const openPostingModal = useCallback(() => setIsPostingModalOpen(true), []);

  const menu = useEditorVideoMenu({ postShort: openPostingModal });

  const showScrubSlider = getShowScrubSliderSelector(
    currentClip?.type,
    showVideoPlayer
  );

  return (
    <div className="lg:flex-1 relative order-1 lg:order-2 h-full min-h-0 flex flex-col">
      {/* 9:16, as tall as the panel allows: the live frame, the Clip player
          and the empty state all take the full height. */}
      <div className="flex-1 min-h-0 flex gap-3">
        <div className="flex-1 min-w-0 min-h-0 flex items-center justify-center relative">
          {!hasLivePreview && !hasPlayableItems ? (
            <div className="h-full aspect-[9/16] bg-card rounded-lg flex flex-col items-center justify-center gap-3">
              <VideoOffIcon className="size-10 text-muted-foreground" />
              <p className="text-muted-foreground text-sm text-center px-4">
                No clips yet. This Short records with the CVM recorder.
              </p>
            </div>
          ) : (
            <div className="h-full w-full flex flex-col items-center max-h-full">
              <LivePreviewFrame />
              <div
                className={cn(
                  "flex-1 min-h-0 aspect-[9/16] relative",
                  !showVideoPlayer && "hidden"
                )}
              >
                <ClipFramePreviewOverlay overlaysByClipId={shortOverlays} />
                <ClipMockupPlayer />
                <PreloadableClipManager
                  clipsToAggressivelyPreload={clipsToAggressivelyPreload}
                  clips={clips
                    .filter((clip) => clipIdsPreloaded.has(clip.frontendId))
                    .filter((clip) => clip.type === "on-database")}
                  finalClipId={clips[clips.length - 1]?.frontendId}
                  state={runningState}
                  currentClipId={currentClipId}
                  currentClipProfile={currentClipProfile}
                  videoFormat={videoFormat}
                  onClipFinished={onClipFinished}
                  onUpdateCurrentTime={onUpdateCurrentTime}
                  playbackRate={playbackRate}
                  scrubSeekTime={scrubSeekTime}
                  overlaysByClipId={shortOverlays}
                  footageNotFound={footageNotFound}
                  previewGainDb={previewGainDb}
                />
              </div>

              {showScrubSlider && currentClip?.type === "on-database" && (
                <input
                  type="range"
                  className="scrub-slider mt-2 w-full max-w-xs shrink-0"
                  min={currentClip.sourceStartTime}
                  max={currentClip.sourceEndTime}
                  step={0.01}
                  value={scrubSeekTime ?? currentClip.sourceStartTime}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => {
                    dispatch({
                      type: "scrub-to-time",
                      time: parseFloat(e.target.value),
                    });
                  }}
                />
              )}
            </div>
          )}
        </div>

        {clips.length > 0 && <ClipLayersList />}
      </div>

      <div className="shrink-0">
        <CvmRecorderControls />
      </div>

      {/* Compact actions bar */}
      <div className="flex items-center justify-between mt-1 shrink-0">
        <span className="text-xs text-muted-foreground truncate">
          {videoTitle}
          {" · " + formatDuration(totalDuration)}
        </span>
        <MissingWordTimingBadge />
        <div className="flex items-center gap-1 shrink-0">
          <ActionsDropdown
            videoId={videoId}
            groups={menu.groups}
            allClipsHaveSilenceDetected={allClipsHaveSilenceDetected}
          />
          <Button size="sm" onClick={openPostingModal}>
            <ListPlusIcon className="w-3.5 h-3.5 mr-1" />
            Queue
          </Button>
        </div>
      </div>

      <ShortsPostingModal
        open={isPostingModalOpen}
        onOpenChange={setIsPostingModalOpen}
        videoId={videoId}
        videoTitle={videoTitle}
      />
      {menu.dialogs}
    </div>
  );
};
