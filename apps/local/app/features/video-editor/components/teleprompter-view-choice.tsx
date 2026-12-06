import { MonitorSpeaker } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  TELEPROMPTER_VIEWS,
  chooseTeleprompterView,
  useTeleprompterView,
} from "@/features/teleprompter/teleprompter-view";
import { TELEPROMPTER_VIEW_LABELS } from "@/features/teleprompter/teleprompter-view-switch";

export function TeleprompterViewChoice() {
  const view = useTeleprompterView();
  return (
    <div
      role="radiogroup"
      aria-label="Teleprompter view"
      className="flex items-center gap-1 rounded-md border px-2"
    >
      <MonitorSpeaker className="mr-1 size-4 text-muted-foreground" />
      {TELEPROMPTER_VIEWS.map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={view === option}
          onClick={() => chooseTeleprompterView(option)}
          className={cn(
            "rounded-full px-2.5 py-0.5 text-xs transition-colors",
            view === option
              ? "bg-primary text-primary-foreground"
              : "bg-muted text-muted-foreground hover:text-foreground"
          )}
        >
          {TELEPROMPTER_VIEW_LABELS[option]}
        </button>
      ))}
    </div>
  );
}
