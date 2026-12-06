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
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { usePlanningRuntime } from "./planning-context";

const UNDO_TOAST_MS = 15_000;

export function LessonDependencySyncDialog() {
  const runtime = usePlanningRuntime();
  const view = useValue(
    "planning-diagram: lesson dependency sync preview",
    () => {
      const changes = runtime?.lessonDependencySync.preview.get();
      if (!runtime || !changes) return null;
      const title = (lessonId: string) =>
        runtime.lesson(lessonId)?.title ?? "A deleted Lesson";
      return changes.map((change) => ({
        lessonId: change.lessonId,
        title: title(change.lessonId),
        removed: change.removed.map((id) => ({ id, title: title(id) })),
        added: change.added.map((id) => ({ id, title: title(id) })),
      }));
    },
    [runtime]
  );
  if (!runtime) return null;
  const sync = runtime.lessonDependencySync;

  const confirm = () => {
    sync.confirm();
    toast.success("Lesson Dependencies synced", {
      duration: UNDO_TOAST_MS,
      action: { label: "Undo", onClick: () => sync.undo() },
    });
  };

  return (
    <Dialog
      open={view !== null}
      onOpenChange={(open) => !open && sync.cancel()}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Sync Lesson Dependencies?</DialogTitle>
          <DialogDescription>
            Each Lesson below gets the Lesson Dependencies its goals imply.
          </DialogDescription>
        </DialogHeader>
        <ul className="max-h-[50vh] space-y-3 overflow-y-auto rounded-md border bg-muted/40 p-3 text-sm">
          {view?.map((lesson) => (
            <li key={lesson.lessonId} className="space-y-1.5">
              <p className="font-medium break-words">{lesson.title}</p>
              <ChangeRow
                label="Remove"
                lessons={lesson.removed}
                className="bg-red-600 text-white"
              />
              <ChangeRow
                label="Add"
                lessons={lesson.added}
                className="bg-emerald-600 text-white"
              />
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={() => sync.cancel()} autoFocus>
            Cancel
          </Button>
          <Button onClick={confirm}>Sync</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ChangeRow({
  label,
  lessons,
  className,
}: {
  label: string;
  lessons: readonly { id: string; title: string }[];
  className: string;
}) {
  if (lessons.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-14 shrink-0 text-xs text-muted-foreground">
        {label}
      </span>
      {lessons.map((lesson) => (
        <span
          key={lesson.id}
          className={cn(
            "rounded-full px-2 py-0.5 text-xs font-medium break-words",
            className
          )}
        >
          {lesson.title}
        </span>
      ))}
    </div>
  );
}
