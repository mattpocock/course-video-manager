import { useValue } from "tldraw";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePlanningRuntime } from "./planning-context";

export function LessonDeleteDialog() {
  const runtime = usePlanningRuntime();
  const request = useValue(
    "planning-diagram: lesson delete request",
    () => runtime?.lessonDeletion.request.get() ?? null,
    [runtime]
  );
  if (!runtime) return null;
  const deletion = runtime.lessonDeletion;
  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => !open && deletion.cancel()}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="break-words">
            Delete {request?.title}?
          </DialogTitle>
          <DialogDescription>
            Its goals stay where they are, in no Lesson.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => deletion.cancel()}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => deletion.confirm()}>
            Delete Lesson
          </Button>
          <Button onClick={() => deletion.removeFromDiagram()} autoFocus>
            Remove from Diagram
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
