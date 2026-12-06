import { cn } from "@/lib/utils";
import {
  TELEPROMPTER_VIEWS,
  chooseTeleprompterView,
  type TeleprompterView,
} from "./teleprompter-view";
import { TYPE } from "./teleprompter-settings";

export const TELEPROMPTER_VIEW_LABELS: Record<TeleprompterView, string> = {
  suggestion: "Suggestion",
  animatic: "Animatic",
};

export function TeleprompterViewSwitch(props: { view: TeleprompterView }) {
  return (
    <div
      role="radiogroup"
      aria-label="Teleprompter view"
      className="absolute bottom-4 right-4 z-40 flex gap-1.5"
      style={{ fontFamily: TYPE.fontFamily }}
    >
      {TELEPROMPTER_VIEWS.map((view) => (
        <button
          key={view}
          type="button"
          role="radio"
          aria-checked={props.view === view}
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => chooseTeleprompterView(view)}
          className={cn(
            "rounded-full px-3 py-1 text-xs",
            props.view === view
              ? "bg-white/25 text-white/80"
              : "bg-white/5 text-white/40 hover:bg-white/10"
          )}
        >
          {TELEPROMPTER_VIEW_LABELS[view]}
        </button>
      ))}
    </div>
  );
}
