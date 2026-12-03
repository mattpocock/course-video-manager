import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { useRevalidator } from "react-router";
import { toastError } from "@/components/ui/toast";
import { postRowSave, StaleWriteRefused } from "@/lib/post-row-save";
import { toastStaleWrite } from "@/lib/stale-write-toast";

export function RenameVideoModal(props: {
  videoId: string;
  currentName: string;
  currentRev: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRename?: (newName: string) => void;
}) {
  const { revalidate } = useRevalidator();
  const [pending, setPending] = useState(false);

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Rename Video</DialogTitle>
        </DialogHeader>
        <form
          method="post"
          action={`/api/videos/${props.videoId}/rename`}
          className="space-y-4 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            const newName = String(
              new FormData(e.currentTarget).get("name") ?? ""
            );
            setPending(true);
            postRowSave({
              key: `video:${props.videoId}`,
              baseRev: props.currentRev,
              action: `/api/videos/${props.videoId}/rename`,
              fields: { name: newName },
            })
              .then(async () => {
                await revalidate();
                if (props.onRename) {
                  props.onRename(newName);
                } else {
                  props.onOpenChange(false);
                }
              })
              .catch((error: unknown) => {
                if (error instanceof StaleWriteRefused) {
                  toastStaleWrite(error.message);
                } else {
                  toastError(error, "Failed to rename the video");
                }
              })
              .finally(() => setPending(false));
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="video-name">Video Name</Label>
            <Input
              id="video-name"
              name="name"
              defaultValue={props.currentName}
              required
            />
          </div>
          <div className="flex justify-end space-x-2">
            <Button
              variant="outline"
              onClick={() => props.onOpenChange(false)}
              type="button"
            >
              Cancel
            </Button>
            <Button type="submit">
              {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
