import { Bot, DatabaseBackup, X } from "lucide-react";
import { AGENT_EDITS, type AgentEditKind } from "./simulate-agent-edit";

export function PlanningDevPanel({
  activity,
  onSimulate,
  onReseed,
  onClose,
}: {
  activity: readonly { id: number; description: string }[];
  onSimulate: (kind: AgentEditKind) => void;
  onReseed: () => void;
  onClose: () => void;
}) {
  return (
    <div className="absolute right-3 bottom-14 z-[400] w-80 rounded-xl border border-zinc-700 bg-zinc-900/95 p-3 text-zinc-200 shadow-2xl shadow-black/60 backdrop-blur">
      <div className="mb-2 flex items-center gap-2">
        <Bot className="size-4 text-violet-300" />
        <h3 className="text-sm font-semibold">Simulate an agent</h3>
        <button
          type="button"
          onClick={onClose}
          title="Close"
          className="ml-auto rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
        >
          <X className="size-4" />
        </button>
      </div>
      <p className="mb-2 text-[11px] leading-snug text-zinc-400">
        Each button edits this browser&apos;s dependencies at random. The canvas
        doesn&apos;t follow: watch the drift. Goals live in the database: change
        one with the cvm CLI, then come back to this window.
      </p>
      <div className="grid grid-cols-2 gap-1.5">
        {AGENT_EDITS.map(({ kind, label }) => (
          <button
            key={kind}
            type="button"
            onClick={() => onSimulate(kind)}
            className="rounded-md border border-zinc-700 bg-zinc-800 px-2 py-1.5 text-xs text-zinc-100 hover:border-zinc-500 hover:bg-zinc-700"
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          onClick={onReseed}
          title="Throw away this browser's dependencies and seed them again, keeping the canvas"
          className="inline-flex items-center justify-center gap-1 rounded-md border border-zinc-700 px-2 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
        >
          <DatabaseBackup className="size-3.5" />
          Re-seed
        </button>
      </div>
      {activity.length > 0 && (
        <ol className="mt-3 space-y-1 border-t border-zinc-800 pt-2 text-[11px] text-zinc-400">
          {activity.map((entry) => (
            <li key={entry.id} className="truncate">
              {entry.description}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
