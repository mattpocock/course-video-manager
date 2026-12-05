export function PriorityBadge({ priority }: { priority: number }) {
  return (
    <span
      title={`Priority ${priority} (lower comes first)`}
      className="shrink-0 rounded-full bg-zinc-800 px-1.5 py-0.5 text-[11px] font-medium text-zinc-300 tabular-nums"
    >
      P{priority}
    </span>
  );
}
