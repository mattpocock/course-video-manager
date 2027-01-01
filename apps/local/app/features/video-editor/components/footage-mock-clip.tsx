import { Player, type PlayerRef } from "@remotion/player";
import { VideoOffIcon } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useRef } from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { RemountCommand } from "@/components/remount-command";
import { AnimaticSubtitle } from "@/features/animatic/animatic-composition";
import type { AnimaticSubtitleStyle } from "@/features/animatic/animatic-subtitles";
import { ANIMATIC_FPS } from "@/features/animatic/animatic-timeline";
import {
  VIDEO_FORMAT_DIMENSIONS,
  type VideoFormat,
} from "@/features/videos/video-format";
import { cn } from "@/lib/utils";
import type { FootageNotFound } from "@/services/clip-source-files.server";
import type { ClipOnDatabase } from "../clip-state-reducer";
import {
  footageMockCueAt,
  footageMockCues,
  footageMockSeconds,
  footageMockSeekSeconds,
  type FootageMockCue,
} from "../footage-mock";
import { usePlayerSubtitles } from "../section-review/section-review-context";
import type { RunningState } from "../video-state-reducer";

type FootageMockCompositionProps = {
  cues: readonly FootageMockCue[];
  format: VideoFormat;
  subtitleStyle: AnimaticSubtitleStyle;
};

const FootageMockComposition = (props: FootageMockCompositionProps) => {
  const text = footageMockCueAt(props.cues, useCurrentFrame() / ANIMATIC_FPS);
  return (
    <AbsoluteFill
      style={{
        backgroundColor: "#3f3f46",
        backgroundImage:
          "repeating-linear-gradient(135deg, rgba(255,255,255,0.05) 0 24px, transparent 24px 48px)",
      }}
    >
      {text !== null && (
        <AnimaticSubtitle
          text={text}
          style={props.subtitleStyle}
          format={props.format}
        />
      )}
    </AbsoluteFill>
  );
};

export const FootageMockClip = (props: {
  clip: ClipOnDatabase;
  footageNotFound: FootageNotFound;
  hidden: boolean;
  state: RunningState;
  playbackRate: number;
  videoFormat: VideoFormat;
  profile: string | undefined;
  scrubSeekTime: number | undefined;
  restarts: number;
  onFinish: () => void;
  onUpdateCurrentTime: (time: number) => void;
}) => {
  if (props.hidden) return null;
  return (
    <FootageMockStage
      key={`${props.clip.frontendId}:${props.restarts}`}
      {...props}
    />
  );
};

const FootageMockStage = (props: Parameters<typeof FootageMockClip>[0]) => {
  const { style: subtitleStyle } = usePlayerSubtitles();
  const playerRef = useRef<PlayerRef>(null);
  const seconds = footageMockSeconds(props.clip);
  const durationInFrames = Math.max(1, Math.round(seconds * ANIMATIC_FPS));
  const size = VIDEO_FORMAT_DIMENSIONS[props.videoFormat];

  const inputProps: FootageMockCompositionProps = useMemo(
    () => ({
      cues: footageMockCues({
        text: props.clip.text,
        durationSeconds: seconds,
        words: props.footageNotFound.words,
        format: props.videoFormat,
      }),
      format: props.videoFormat,
      subtitleStyle,
    }),
    [
      props.clip.text,
      seconds,
      props.footageNotFound.words,
      props.videoFormat,
      subtitleStyle,
    ]
  );

  const isPlaying = props.state === "playing";
  const scrubFrame =
    !isPlaying && props.scrubSeekTime !== undefined
      ? Math.min(
          durationInFrames - 1,
          Math.round(
            footageMockSeekSeconds(props.clip, props.scrubSeekTime) *
              ANIMATIC_FPS
          )
        )
      : undefined;

  const onEnded = useEffectEvent(() => props.onFinish());
  const onFrameUpdate = useEffectEvent(
    (event: { detail: { frame: number } }) => {
      if (scrubFrame !== undefined && event.detail.frame !== scrubFrame) {
        playerRef.current?.seekTo(scrubFrame);
        return;
      }
      props.onUpdateCurrentTime(event.detail.frame / ANIMATIC_FPS);
    }
  );

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    player.addEventListener("ended", onEnded);
    player.addEventListener("frameupdate", onFrameUpdate);
    return () => {
      player.removeEventListener("ended", onEnded);
      player.removeEventListener("frameupdate", onFrameUpdate);
    };
  }, []);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    if (isPlaying) player.play();
    else player.pause();
  }, [isPlaying]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player || scrubFrame === undefined) return;
    player.pause();
    player.seekTo(scrubFrame);
  }, [scrubFrame]);

  return (
    <div
      className={cn(
        "relative w-full overflow-hidden bg-[#101011]",
        props.profile === "TikTok" && "w-92"
      )}
      data-testid="footage-mock"
    >
      <Player
        ref={playerRef}
        component={FootageMockComposition}
        inputProps={inputProps}
        fps={ANIMATIC_FPS}
        durationInFrames={durationInFrames}
        compositionWidth={size.width}
        compositionHeight={size.height}
        style={{ width: "100%" }}
        playbackRate={props.playbackRate}
        loop={false}
        moveToBeginningWhenEnded={false}
        autoPlay={isPlaying}
        controls={false}
        clickToPlay={false}
        spaceKeyToPlayOrPause={false}
      />
      <div className="absolute left-2 top-2 flex max-w-[90%] flex-col items-start gap-1">
        <div
          className="flex items-center gap-1.5 rounded bg-black/70 px-2 py-1 text-xs font-medium text-amber-300"
          title={`${props.footageNotFound.headline}: ${props.footageNotFound.path}`}
          data-testid="footage-not-found"
        >
          <VideoOffIcon className="size-3.5" />
          Footage not found
        </div>
        {props.footageNotFound.remountCommands.map((command) => (
          <div key={command} className="w-full max-w-xl">
            <RemountCommand command={command} />
          </div>
        ))}
      </div>
    </div>
  );
};
