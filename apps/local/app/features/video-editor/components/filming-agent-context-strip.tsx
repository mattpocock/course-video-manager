import { cn } from "@/lib/utils";
import {
  CheckGlyph,
  estimateTokens,
  fmtTok,
} from "@/features/article-writer/inline-context-strip";
import { Layers } from "lucide-react";
import {
  getPickedRepoFiles,
  PREVIOUS_VIDEO_CLIP_LIMIT,
} from "../suggestions-reducer";
import type { filmingAgentReducer } from "../filming-agent-reducer";
import { SuggestionsContextModal } from "./suggestions-context-modal";

const SOURCES: {
  source: filmingAgentReducer.ToggleableSource;
  label: string;
}[] = [
  { source: "diagram", label: "Diagram" },
  { source: "previousVideo", label: "Previous video" },
];

export function FilmingAgentContextStrip(props: {
  state: filmingAgentReducer.State;
  onToggleSource: (source: filmingAgentReducer.ToggleableSource) => void;
  onContextClick: () => void;
  onContextDismiss: () => void;
  onFilesPicked: (paths: string[]) => void;
}) {
  const { state } = props;
  const picked = getPickedRepoFiles(state);
  const texts: Record<filmingAgentReducer.ToggleableSource, string> = {
    diagram: state.diagramText,
    previousVideo: state.previousVideoClips.join("\n"),
  };
  const previousVideoInReach =
    (state.context?.clips.length ?? 0) < PREVIOUS_VIDEO_CLIP_LIMIT;

  return (
    <div className="flex flex-none flex-wrap items-center gap-1.5 border-b px-3 py-2">
      <button
        type="button"
        onClick={props.onContextClick}
        className="mr-1 flex items-center gap-1.5 rounded-md px-1 py-0.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        title="Pick repo files to add to the conversation."
      >
        <Layers className="size-3.5" />
        <span>Context{picked.length > 0 ? ` (${picked.length})` : ""}</span>
      </button>
      {SOURCES.map(({ source, label }) => {
        const present = texts[source].trim().length > 0;
        const out = source === "previousVideo" && !previousVideoInReach;
        const on = state.included[source] && present && !out;
        return (
          <button
            key={source}
            type="button"
            aria-pressed={state.included[source]}
            onClick={() => props.onToggleSource(source)}
            className={cn(
              "flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] transition-colors",
              on
                ? "bg-background hover:bg-muted"
                : "bg-transparent text-muted-foreground opacity-70"
            )}
            title={
              out
                ? `Not added once ${PREVIOUS_VIDEO_CLIP_LIMIT} clips are before the Insertion Point`
                : `Add the ${label} to the conversation`
            }
          >
            <CheckGlyph state={on} />
            <span>{label}</span>
            <span className="w-9 text-right font-mono tabular-nums text-muted-foreground">
              {present ? fmtTok(estimateTokens(texts[source])) : "–"}
            </span>
          </button>
        );
      })}
      <SuggestionsContextModal
        state={state}
        onDismiss={props.onContextDismiss}
        onFilesPicked={props.onFilesPicked}
      />
    </div>
  );
}
