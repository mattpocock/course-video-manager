import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { PlanningDeleteRequest } from "./planning-runtime";

export function PlanningDeleteDialog({
  request,
  onConfirm,
  onCancel,
}: {
  request: PlanningDeleteRequest | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const count = request?.goals.length ?? 0;
  const noun = count === 1 ? "learning goal" : `${count} learning goals`;
  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => !open && onCancel()}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete {noun}?</DialogTitle>
          <DialogDescription>
            Deleting {count === 1 ? "this box" : "these boxes"} deletes the{" "}
            {count === 1 ? "goal" : "goals"} and {count === 1 ? "its" : "their"}{" "}
            dependencies from the database. Ctrl+Z brings everything back.
          </DialogDescription>
        </DialogHeader>
        <ul className="max-h-48 space-y-1 overflow-y-auto rounded-md border bg-muted/40 p-2 text-sm">
          {request?.goals.map((goal) => (
            <li key={goal.goalId} className="truncate">
              {goal.title || "Untitled goal"}
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={onConfirm} autoFocus>
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
