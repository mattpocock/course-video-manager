import { useState } from "react";
import { ClapperboardIcon } from "lucide-react";
import { useContextSelector } from "use-context-selector";
import { cn } from "@/lib/utils";
import { holdsRecordingSession } from "../cvm-recorder-reducer";
import { requestFilming } from "../filming-toggle";
import { useCvmRecorderSelector } from "../use-cvm-recorder-selector";
import { VideoEditorContext } from "../video-editor-context";

export const FilmingToggle = () => {
  const filming = useContextSelector(VideoEditorContext, (ctx) => ctx.filming);
  const onFilmingChange = useContextSelector(
    VideoEditorContext,
    (ctx) => ctx.onFilmingChange
  );
  const holds = useCvmRecorderSelector(holdsRecordingSession);
  const [refusal, setRefusal] = useState<string | null>(null);
  const refusalWhileHeld = holds ? refusal : null;
  if (!onFilmingChange) return null;

  const onClick = () => {
    const next = requestFilming(
      { filming, holdsRecordingSession: holds },
      !filming
    );
    setRefusal(next.refusal);
    if (next.filming !== filming) onFilmingChange(next.filming);
  };

  return (
    <div className="flex items-center gap-2">
      {refusalWhileHeld && (
        <span role="alert" className="text-xs text-amber-500">
          {refusalWhileHeld}
        </span>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={filming}
        onClick={onClick}
        title={
          filming
            ? "Filming: the recorder, Stream Deck and teleprompter are connected"
            : "Not filming: no recorder, Stream Deck or teleprompter is connected"
        }
        className={cn(
          "flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium transition-colors",
          filming
            ? "bg-red-600 text-white hover:bg-red-700"
            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
        )}
      >
        <ClapperboardIcon className="size-3.5" />
        {filming ? "Filming" : "Filming off"}
      </button>
    </div>
  );
};
