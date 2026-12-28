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
import { lessonHasVideosMessage } from "@/services/lesson-has-videos-message";

export function LessonDeleteDialog() {
  const runtime = usePlanningRuntime();
  const request = useValue(
    "planning-diagram: lesson delete request",
    () => runtime?.lessonDeletion.request.get() ?? null,
    [runtime]
  );
  if (!runtime) return null;
  const deletion = runtime.lessonDeletion;
  const lessons = request?.lessons ?? [];
  const one = lessons.length === 1;
  const name = one ? lessons[0]?.title : `${lessons.length} Lessons`;
  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => !open && deletion.cancel()}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="break-words">Delete {name}?</DialogTitle>
          <DialogDescription>
            Remove from Diagram puts {one ? "it" : "them"} back in the tray.
            Delete {one ? "Lesson" : "Lessons"} deletes {one ? "it" : "them"}{" "}
            from the Course. Either way, {one ? "its" : "their"} goals stay
            where they are, in no Lesson.
          </DialogDescription>
        </DialogHeader>
        {!one && (
          <ul className="max-h-48 space-y-1 overflow-y-auto rounded-md border bg-muted/40 p-2 text-sm">
            {lessons.map((lesson) => (
              <li key={lesson.shapeId} className="break-words">
                {lesson.title}
              </li>
            ))}
          </ul>
        )}
        {request?.titleWithVideos && (
          <p className="text-sm text-muted-foreground">
            {lessonHasVideosMessage(request.titleWithVideos)}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => deletion.cancel()}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={request?.titleWithVideos != null}
            onClick={() => deletion.confirm()}
          >
            Delete {one ? "Lesson" : "Lessons"}
          </Button>
          <Button onClick={() => deletion.removeFromDiagram()} autoFocus>
            Remove from Diagram
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
