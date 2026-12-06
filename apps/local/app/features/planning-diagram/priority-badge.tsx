import { PRIORITY_STYLES, type Priority } from "@/components/priority-selector";
import { cn } from "@/lib/utils";

const isPriority = (value: number): value is Priority =>
  value in PRIORITY_STYLES;

export function PriorityBadge({ priority }: { priority: number }) {
  return (
    <span
      title={`Priority ${priority} (lower comes first)`}
      className={cn(
        "shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums",
        isPriority(priority)
          ? PRIORITY_STYLES[priority]
          : "bg-zinc-800 text-zinc-300"
      )}
    >
      P{priority}
    </span>
  );
}
