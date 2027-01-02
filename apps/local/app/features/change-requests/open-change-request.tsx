import { useEffect, useState } from "react";
import { Link, useFetcher } from "react-router";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { announceBranchWrite } from "@/features/branch-bar/branch-writes";
import { cn } from "@/lib/utils";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export const changeRequestHref = (courseId: string, changeRequestId: string) =>
  `/courses/${encodeURIComponent(courseId)}/change-requests/${encodeURIComponent(changeRequestId)}`;

const branchesAction = (courseId: string) =>
  `/courses/${encodeURIComponent(courseId)}/branches`;

export function ChangeRequestLink({
  courseId,
  changeRequest,
  className,
  children,
}: {
  courseId: string;
  changeRequest: { readonly id: string; readonly title: string };
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <Link
      to={changeRequestHref(courseId, changeRequest.id)}
      className={cn("text-foreground hover:underline", className)}
    >
      {changeRequest.title}
      {children}
    </Link>
  );
}

export function OpenChangeRequest({
  courseId,
  branch,
  commitsAhead,
  uncommittedChanges = 0,
  variant = "outline",
  className,
}: {
  courseId: string;
  branch: string;
  commitsAhead: number;
  uncommittedChanges?: number;
  variant?: "default" | "outline";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const fetcher = useFetcher<{ readonly error: string | null }>();
  const busy = fetcher.state !== "idle";
  const error = fetcher.data?.error ?? null;
  const opened = fetcher.state === "idle" && fetcher.data?.error === null;
  const openIt = () => {
    if (busy) return;
    void fetcher.submit(
      { intent: "open-change-request", name: branch, title, description },
      { method: "post", action: branchesAction(courseId) }
    );
  };
  useEffect(() => {
    if (!opened) return;
    setOpen(false);
    announceBranchWrite();
  }, [opened]);
  return (
    <>
      <Button
        variant={variant}
        size="sm"
        className={className}
        onClick={() => setOpen(true)}
      >
        Open Change Request
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Open a Change Request for "{branch}"</DialogTitle>
            <DialogDescription>
              It asks for the Branch's {plural(commitsAhead, "Commit")} to land
              on main. Anyone with Can Merge merges it.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor={`cr-title-${branch}`}>Title</Label>
              <Input
                id={`cr-title-${branch}`}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`cr-description-${branch}`}>Description</Label>
              <textarea
                id={`cr-description-${branch}`}
                className="min-h-20 rounded-md border bg-transparent px-3 py-2 text-sm"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    openIt();
                  }
                }}
              />
            </div>
          </div>
          {uncommittedChanges > 0 && (
            <p className="text-sm text-amber-600 dark:text-amber-400">
              {plural(uncommittedChanges, "uncommitted change")}{" "}
              {uncommittedChanges === 1 ? "isn't" : "aren't"} in this Change
              Request. Commit {uncommittedChanges === 1 ? "it" : "them"} first,
              or {uncommittedChanges === 1 ? "it stays" : "they stay"} on the
              Branch.
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={busy} title="Open (Ctrl+Enter)" onClick={openIt}>
              Open
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
