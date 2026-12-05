import { NotebookPen } from "lucide-react";

export function PlanningProfileIndicator() {
  return (
    <div
      role="status"
      title="CVM_PROFILE=planning: no filming, Footage, exports or background Jobs on this machine."
      className="fixed bottom-4 left-1/2 z-40 -translate-x-1/2 flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-sm"
    >
      <NotebookPen className="size-3.5" />
      Planning profile
    </div>
  );
}
