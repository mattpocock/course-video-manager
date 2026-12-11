import { Player, type PlayerRef } from "@remotion/player";
import { useEffect, useMemo, useRef } from "react";
import { useContextSelector } from "use-context-selector";
import {
  AnimaticComposition,
  type AnimaticCompositionProps,
} from "@/features/animatic/animatic-composition";
import { useAnimaticAudioPrefetch } from "@/features/animatic/animatic-audio-prefetch";
import {
  useAnimaticSubtitleStyle,
  useAnimaticSubtitles,
} from "@/features/animatic/animatic-subtitles";
import { ANIMATIC_FPS } from "@/features/animatic/animatic-timeline";
import {
  clipMockupAudioPrefetch,
  clipMockupPlayback,
} from "../clip-mockup-playback";
import { getCurrentClipMockup } from "../video-editor-selectors";
import { VideoEditorContext } from "../video-editor-context";

const UPCOMING_FRAMES_TO_PRELOAD = 2;

export const ClipMockupPlayer = () => {
  const items = useContextSelector(VideoEditorContext, (ctx) => ctx.items);
  const currentClipId = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.currentClipId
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
        <ClipMockupStage key={current.mockup.frontendId} {...current} />
      )}
    </>
  );
};

const ClipMockupStage = (props: {
  mockup: Parameters<typeof clipMockupPlayback>[0];
  position: number;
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
  const [showSubtitles] = useAnimaticSubtitles();
  const [subtitleStyle] = useAnimaticSubtitleStyle();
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
    if (runningState === "playing") player.play();
    else player.pause();
  }, [runningState]);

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
        loop={false}
        autoPlay={runningState === "playing"}
        controls={false}
        clickToPlay={false}
        spaceKeyToPlayOrPause={false}
      />
    </div>
  );
};
