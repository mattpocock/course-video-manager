import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { planningPageReducer } from "./planning-page-reducer";

export function PlanningAddVideoDialog({
  request,
  lessonTitle,
  onConfirm,
  onCancel,
}: {
  request: planningPageReducer.AddVideo | null;
  lessonTitle: string;
  onConfirm: (title: string) => void;
  onCancel: () => void;
}) {
  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => !open && onCancel()}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="break-words">
            Add Video to {lessonTitle}
          </DialogTitle>
        </DialogHeader>
        <form
          key={request?.lessonId}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onConfirm(String(new FormData(e.currentTarget).get("title") ?? ""));
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="planning-video-title">Video name</Label>
            <Input
              id="planning-video-title"
              name="title"
              defaultValue={request?.title}
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button variant="outline" type="button" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" disabled={request?.saving}>
              {request?.saving && <Loader2 className="size-4 animate-spin" />}
              Add Video
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
