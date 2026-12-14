import { Gauge } from "lucide-react";
import { PopoverClose } from "@radix-ui/react-popover";
import { useEffect } from "react";
import { useContextSelector } from "use-context-selector";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { AnimaticCommentThread } from "@/features/animatic/animatic-comments";
import { ANIMATIC_PLAYBACK_RATES } from "@/features/animatic/animatic-playback-rate";
import {
  formatSectionClock,
  sectionClockAt,
  type AnimaticSectionRunTime,
} from "@/features/animatic/animatic-section-clock";
import { AnimaticSubtitlesMenu } from "@/features/animatic/animatic-subtitles-menu";
import { shouldIgnoreKeyboardShortcut } from "@/hooks/should-ignore-keyboard-shortcut";
import { getCurrentClipMockup } from "../video-editor-selectors";
import { VideoEditorContext } from "../video-editor-context";
import { editorRunTime } from "./editor-run-time";
import {
  useVisibleSectionReview,
  type ReviewSubtitles,
} from "./section-review-context";

export const SectionReviewBar = () => {
  const review = useVisibleSectionReview();
  const hasClipMockups = useContextSelector(VideoEditorContext, (ctx) =>
    ctx.items.some((item) => item.type === "clip-mockup")
  );
  if (!review || !hasClipMockups) return null;
  return (
    <div
      className="mt-2 flex items-center gap-2 rounded-md bg-neutral-900 px-2 py-1.5 text-white"
      data-testid="section-review-bar"
    >
      {review.sectionAround && (
        <SectionClock sectionAround={review.sectionAround} />
      )}
      <div className="ml-auto flex items-center gap-2">
        <CurrentClipMockupComments />
        <PlaybackRateControl />
        <AnimaticSubtitlesMenu {...review.subtitles} />
      </div>
      <SubtitlesKey subtitles={review.subtitles} />
    </div>
  );
};

const SectionClock = (props: { sectionAround: AnimaticSectionRunTime }) => {
  const items = useContextSelector(VideoEditorContext, (ctx) => ctx.items);
  const currentClipId = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.currentClipId
  );
  const currentTimeInClip = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.currentTimeInClip
  );
  const playbackRate = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.playbackRate
  );
  const place = editorRunTime({
    items,
    sectionAround: props.sectionAround,
    currentClipId,
    currentTimeInClip,
  });
  return (
    <span
      title="Left in the whole Section, at the speed you are watching"
      className="px-1 font-mono text-sm tabular-nums tracking-wide"
      data-testid="section-clock"
    >
      {formatSectionClock(sectionClockAt({ ...place, playbackRate }))}
    </span>
  );
};

const PlaybackRateControl = () => {
  const playbackRate = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.playbackRate
  );
  const dispatch = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.dispatch
  );
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Playback rate: ${playbackRate}x`}
          title="Playback rate (L for 2x, K for 1x)"
          className="allow-keydown flex items-center gap-1 rounded-md bg-black/70 p-1.5 font-mono text-sm tabular-nums hover:bg-black/90"
        >
          <Gauge className="size-5" />
          {playbackRate}x
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-auto gap-1 p-2">
        {ANIMATIC_PLAYBACK_RATES.map((rate) => (
          <PopoverClose key={rate} asChild>
            <Button
              size="sm"
              variant={rate === playbackRate ? "secondary" : "ghost"}
              aria-pressed={rate === playbackRate}
              onClick={() =>
                dispatch({ type: "playback-rate-chosen", playbackRate: rate })
              }
            >
              {rate}x
            </Button>
          </PopoverClose>
        ))}
      </PopoverContent>
    </Popover>
  );
};

const CurrentClipMockupComments = () => {
  const currentId = useContextSelector(
    VideoEditorContext,
    (ctx) =>
      getCurrentClipMockup(ctx.items, ctx.currentClipId)?.mockup.clipMockupId
  );
  const dispatch = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.dispatch
  );
  if (!currentId) return null;
  return (
    <AnimaticCommentThread
      variant="stage"
      target={{ type: "clip-mockup", id: currentId }}
      onOpen={() => dispatch({ type: "press-pause" })}
    />
  );
};

const SubtitlesKey = (props: { subtitles: ReviewSubtitles }) => {
  const { showSubtitles, onShowSubtitles } = props.subtitles;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (shouldIgnoreKeyboardShortcut(e)) return;
      if (e.key !== "c" || e.ctrlKey || e.metaKey) return;
      onShowSubtitles(!showSubtitles);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showSubtitles, onShowSubtitles]);
  return null;
};
