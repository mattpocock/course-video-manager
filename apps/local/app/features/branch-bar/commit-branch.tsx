import { useEffect, useState } from "react";
import { GitCommitHorizontal, TriangleAlert } from "lucide-react";
import { Link, useFetcher } from "react-router";
import type { BranchBar } from "@cvm/core/services/branch-bar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { announceBranchWrite } from "./branch-writes";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const branchesAction = (courseId: string) =>
  `/courses/${encodeURIComponent(courseId)}/branches`;

export const conflictsHref = (courseId: string, branch: string) =>
  `/courses/${encodeURIComponent(courseId)}/conflicts?branch=${encodeURIComponent(branch)}`;

const blockedBy = (changes: number, conflicts: number): string | null => {
  if (conflicts > 0)
    return `Resolve ${plural(conflicts, "Conflict")} to Commit`;
  if (changes === 0)
    return "Nothing to Commit: the Draft matches the Branch's head";
  return null;
};

export function ConflictsChip({ bar }: { bar: BranchBar }) {
  const conflicts = bar.unresolvedConflicts ?? 0;
  if (conflicts === 0) return null;
  return (
    <Link
      to={conflictsHref(bar.courseId, bar.branch)}
      className="inline-flex items-center gap-1 rounded bg-destructive/15 px-1.5 py-px font-medium text-destructive hover:underline"
    >
      <TriangleAlert className="size-3" aria-hidden />
      {plural(conflicts, "Conflict")}: resolve
    </Link>
  );
}

export function CommitBranch({ bar }: { bar: BranchBar }) {
  const changes = bar.uncommittedChanges ?? 0;
  const blocked = blockedBy(changes, bar.unresolvedConflicts ?? 0);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const fetcher = useFetcher<{ readonly error: string | null }>();
  const busy = fetcher.state !== "idle";
  const error = fetcher.data?.error ?? null;
  const committed = fetcher.state === "idle" && fetcher.data?.error === null;
  const commit = () => {
    if (busy) return;
    void fetcher.submit(
      { intent: "commit", name: bar.branch, message },
      { method: "post", action: branchesAction(bar.courseId) }
    );
  };
  useEffect(() => {
    if (!committed) return;
    setOpen(false);
    setMessage("");
    announceBranchWrite();
  }, [committed]);
  return (
    <>
      <Button
        variant={blocked === null ? "default" : "outline"}
        size="sm"
        className="h-6 gap-1 px-2 text-xs"
        disabled={blocked !== null}
        title={blocked ?? undefined}
        onClick={() => setOpen(true)}
      >
        <GitCommitHorizontal className="size-3.5" aria-hidden />
        Commit
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Commit "{bar.branch}"</DialogTitle>
            <DialogDescription>
              Records the Draft as a new Commit on {bar.branch}. The Draft stays
              as it is, and nothing is released.
            </DialogDescription>
          </DialogHeader>
          {bar.uncommitted.length > 0 && (
            <ul className="max-h-40 list-disc overflow-y-auto pl-5 text-sm text-muted-foreground">
              {bar.uncommitted.map((line) => (
                <li key={line}>{line}</li>
              ))}
              {changes > bar.uncommitted.length && (
                <li>and {changes - bar.uncommitted.length} more</li>
              )}
            </ul>
          )}
          <div className="flex flex-col gap-1">
            <Label htmlFor={`commit-message-${bar.branch}`}>Message</Label>
            <textarea
              id={`commit-message-${bar.branch}`}
              className="min-h-24 rounded-md border bg-transparent px-3 py-2 text-sm"
              placeholder={"A one-line summary\n\nThen, if you like, more."}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  commit();
                }
              }}
            />
            <p className="text-xs text-muted-foreground">
              The first line is the Commit's summary.
            </p>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={busy}
              title="Commit (Ctrl+Enter)"
              onClick={commit}
            >
              Commit {plural(changes, "change")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
