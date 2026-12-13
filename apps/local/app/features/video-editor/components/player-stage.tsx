import { useRef, type ReactNode } from "react";
import type { VideoFormat } from "@/features/videos/video-format";
import { cn } from "@/lib/utils";
import { useFullscreen } from "../hooks/use-fullscreen";
import type { PlayerVolume } from "../player-volume";
import { PlayerControls } from "./player-controls";

const PICTURE_CLASSES = {
  landscape: {
    inPage: "w-full aspect-[16/9] overflow-hidden",
    fullscreen: "w-[min(100vw,calc(100vh*16/9))] aspect-[16/9] overflow-hidden",
  },
  short: {
    inPage: "flex-1 min-h-0 aspect-[9/16]",
    fullscreen: "h-[min(100vh,calc(100vw*16/9))] aspect-[9/16]",
  },
} satisfies Record<VideoFormat, { inPage: string; fullscreen: string }>;

export const PlayerStage = (props: {
  videoFormat: VideoFormat;
  volume: PlayerVolume;
  onVolume: (next: PlayerVolume) => void;
  className: string;
  children: ReactNode;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const { isFullscreen, toggleFullscreen } = useFullscreen(ref);
  const picture = PICTURE_CLASSES[props.videoFormat];
  return (
    <div
      ref={ref}
      data-testid="player-stage"
      className={cn(
        "relative flex flex-col items-center",
        props.className,
        isFullscreen && "justify-center bg-black"
      )}
    >
      <div
        className={cn(
          "relative",
          isFullscreen ? picture.fullscreen : picture.inPage
        )}
      >
        {props.children}
      </div>
      <PlayerControls
        volume={props.volume}
        onVolume={props.onVolume}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
      />
    </div>
  );
};
