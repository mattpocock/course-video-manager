import { Player, type PlayerRef } from "@remotion/player";
import { useEffect, useMemo, useRef } from "react";
import { useContextSelector } from "use-context-selector";
import {
  AnimaticComposition,
  type AnimaticCompositionProps,
} from "@/features/animatic/animatic-composition";
import { useAnimaticAudioPrefetch } from "@/features/animatic/animatic-audio-prefetch";
import { usePlayerSubtitles } from "../section-review/section-review-context";
import { ANIMATIC_FPS } from "@/features/animatic/animatic-timeline";
import {
  clipMockupAudioPrefetch,
  clipMockupPlayback,
} from "../clip-mockup-playback";
import { getCurrentClipMockup } from "../video-editor-selectors";
import { VideoEditorContext } from "../video-editor-context";

const UPCOMING_FRAMES_TO_PRELOAD = 2;

export const ClipMockupPlayer = (props: { volume: number }) => {
  const items = useContextSelector(VideoEditorContext, (ctx) => ctx.items);
  const currentClipId = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.currentClipId
  );
  const playheadRestarts = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.playheadRestarts
  );
  const current = useMemo(
    () => getCurrentClipMockup(items, currentClipId),
    [items, currentClipId]
  );
  const prefetch = useMemo(
    () => clipMockupAudioPrefetch(items, currentClipId),
    [items, currentClipId]
  );
  useAnimaticAudioPrefetch(prefetch.segments, prefetch.activeIndex);

  const framesAhead = prefetch.segments
    .slice(
      prefetch.activeIndex + 1,
      prefetch.activeIndex + 1 + UPCOMING_FRAMES_TO_PRELOAD
    )
    .flatMap(({ mockup }) => (mockup.imageMissing ? [] : [mockup.imageUrl]));

  return (
    <>
      {framesAhead.map((url) => (
        <img key={url} src={url} alt="" hidden />
      ))}
      {current && (
        <ClipMockupStage
          key={`${current.mockup.frontendId}:${playheadRestarts}`}
          {...current}
          volume={props.volume}
        />
      )}
    </>
  );
};

const ClipMockupStage = (props: {
  mockup: Parameters<typeof clipMockupPlayback>[0];
  position: number;
  volume: number;
}) => {
  const videoFormat = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.videoFormat
  );
  const runningState = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.runningState
  );
  const playbackRate = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.playbackRate
  );
  const onClipFinished = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.onClipFinished
  );
  const onUpdateCurrentTime = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.onUpdateCurrentTime
  );
  const scrubSeekTime = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.scrubSeekTime
  );
  const { showSubtitles, style: subtitleStyle } = usePlayerSubtitles();
  const playerRef = useRef<PlayerRef>(null);

  const playback = useMemo(
    () => clipMockupPlayback(props.mockup, props.position, videoFormat),
    [props.mockup, props.position, videoFormat]
  );
  const inputProps: AnimaticCompositionProps = useMemo(
    () => ({
      segments: [playback.segment],
      format: videoFormat,
      showSubtitles,
      subtitleStyle,
    }),
    [playback, videoFormat, showSubtitles, subtitleStyle]
  );

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const onEnded = () => onClipFinished();
    player.addEventListener("ended", onEnded);
    return () => player.removeEventListener("ended", onEnded);
  }, [onClipFinished]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const onFrameUpdate = (event: { detail: { frame: number } }) =>
      onUpdateCurrentTime(event.detail.frame / ANIMATIC_FPS);
    player.addEventListener("frameupdate", onFrameUpdate);
    return () => player.removeEventListener("frameupdate", onFrameUpdate);
  }, [onUpdateCurrentTime]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    if (runningState === "playing") player.play();
    else player.pause();
  }, [runningState]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player || scrubSeekTime === undefined) return;
    player.pause();
    player.seekTo(Math.round(scrubSeekTime * ANIMATIC_FPS));
  }, [scrubSeekTime]);

  useEffect(() => {
    playerRef.current?.setVolume(props.volume);
  }, [props.volume]);

  return (
    <div
      className="absolute inset-0 z-30 bg-black"
      data-testid="clip-mockup-player"
    >
      <Player
        ref={playerRef}
        component={AnimaticComposition}
        inputProps={inputProps}
        fps={ANIMATIC_FPS}
        durationInFrames={playback.durationInFrames}
        compositionWidth={playback.compositionWidth}
        compositionHeight={playback.compositionHeight}
        style={{ width: "100%", height: "100%" }}
        playbackRate={playbackRate}
        volumePersistenceKey="video-editor:clip-mockup-volume"
        loop={false}
        moveToBeginningWhenEnded={false}
        autoPlay={runningState === "playing"}
        controls={false}
        clickToPlay={false}
        spaceKeyToPlayOrPause={false}
      />
    </div>
  );
};
