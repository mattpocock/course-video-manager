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
  onUnplace,
  onConfirm,
  onCancel,
}: {
  request: PlanningDeleteRequest | null;
  onUnplace: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const count = request?.goals.length ?? 0;
  const noun = count === 1 ? "learning goal" : `${count} learning goals`;
  const them = count === 1 ? "it" : "them";
  const its = count === 1 ? "its" : "their";
  const theGoals = count === 1 ? "the goal" : "the goals";
  const unplaced = request?.via === "tray";
  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => !open && onCancel()}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {unplaced ? `Delete ${noun}?` : `Remove ${noun} from the diagram?`}
          </DialogTitle>
          <DialogDescription>
            {unplaced ? (
              <>
                Delete deletes {theGoals} and {its} dependencies from the
                database. Ctrl+Z undoes it.
              </>
            ) : (
              <>
                Remove from Diagram puts {them} back in Unplaced goals, keeping{" "}
                {its} dependencies. Delete deletes {theGoals} and {its}{" "}
                dependencies from the database. Ctrl+Z undoes either.
              </>
            )}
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
          <Button variant="outline" onClick={onCancel} autoFocus={unplaced}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            {count === 1 ? "Delete learning goal" : "Delete learning goals"}
          </Button>
          {!unplaced && (
            <Button onClick={onUnplace} autoFocus>
              Remove from Diagram
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
