import { Maximize, Minimize, Volume2, VolumeX } from "lucide-react";
import type { ChangeEvent, MouseEvent, PointerEvent } from "react";
import { useContextSelector } from "use-context-selector";
import { cn } from "@/lib/utils";
import {
  audibleVolume,
  muteToggled,
  volumeChosen,
  type PlayerVolume,
} from "../player-volume";
import { VideoEditorContext } from "../video-editor-context";
import { getScrubRange } from "../playback-progress";
import { getCurrentClipMockup } from "../video-editor-selectors";

const giveKeysBackToEditor = (
  event: PointerEvent<HTMLElement> | MouseEvent<HTMLElement>
) => event.currentTarget.blur();

export const PlayerControls = (props: {
  volume: PlayerVolume;
  onVolume: (next: PlayerVolume) => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}) => {
  const { volume, onVolume, isFullscreen } = props;
  const audible = audibleVolume(volume);
  const isPaused = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.runningState === "paused"
  );
  const muteLabel = audible === 0 ? "Unmute" : "Mute";
  const fullscreenLabel = isFullscreen ? "Exit fullscreen" : "Fullscreen";

  return (
    <div
      role="group"
      aria-label="Player controls"
      className={cn(
        "flex w-full shrink-0 items-center gap-3",
        isFullscreen
          ? "absolute inset-x-0 bottom-0 z-50 bg-black/70 px-4 py-3 text-white transition-opacity [--border:rgb(255_255_255/0.4)] [--foreground:white] [--ring:white]"
          : "mt-2",
        isFullscreen &&
          !isPaused &&
          "opacity-0 hover:opacity-100 has-focus-visible:opacity-100"
      )}
    >
      <ScrubSlider />
      <button
        type="button"
        aria-label={muteLabel}
        title={muteLabel}
        className="shrink-0 rounded p-1 hover:bg-muted/60"
        onClick={(event) => {
          giveKeysBackToEditor(event);
          onVolume(muteToggled(volume));
        }}
      >
        {audible === 0 ? (
          <VolumeX className="size-5" />
        ) : (
          <Volume2 className="size-5" />
        )}
      </button>
      <div className="flex w-20 shrink-0 items-center">
        <input
          type="range"
          aria-label="Volume"
          className="scrub-slider"
          min={0}
          max={1}
          step={0.01}
          value={audible}
          onPointerUp={giveKeysBackToEditor}
          onChange={(event: ChangeEvent<HTMLInputElement>) =>
            onVolume(volumeChosen(event.target.valueAsNumber))
          }
        />
      </div>
      <button
        type="button"
        aria-label={fullscreenLabel}
        title={fullscreenLabel}
        className="shrink-0 rounded p-1 hover:bg-muted/60"
        onClick={(event) => {
          giveKeysBackToEditor(event);
          props.onToggleFullscreen();
        }}
      >
        {isFullscreen ? (
          <Minimize className="size-5" />
        ) : (
          <Maximize className="size-5" />
        )}
      </button>
    </div>
  );
};

const ScrubSlider = () => {
  const current = useContextSelector(
    VideoEditorContext,
    (ctx) =>
      ctx.currentClip ??
      getCurrentClipMockup(ctx.items, ctx.currentClipId)?.mockup
  );
  const scrubSeekTime = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.scrubSeekTime
  );
  const currentTimeInClip = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.currentTimeInClip
  );
  const dispatch = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.dispatch
  );
  const range = getScrubRange(current);
  return (
    <input
      type="range"
      aria-label="Playhead"
      className="scrub-slider min-w-0 flex-1 disabled:invisible"
      disabled={range === null}
      min={range?.start ?? 0}
      max={range?.end ?? 1}
      step={0.01}
      value={scrubSeekTime ?? (range?.start ?? 0) + currentTimeInClip}
      onPointerUp={giveKeysBackToEditor}
      onChange={(event: ChangeEvent<HTMLInputElement>) =>
        dispatch({ type: "scrub-to-time", time: event.target.valueAsNumber })
      }
    />
  );
};
