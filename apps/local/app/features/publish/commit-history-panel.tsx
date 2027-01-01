import { Button } from "@/components/ui/button";
import { toDate } from "@/packages/clock";
import { Link, useFetcher } from "react-router";
import { useConfirmDialog } from "@/features/action-menu/confirm-dialog";
import { describePublishStatus } from "./publish-action";
import type { CommitHistoryRow } from "./commit-history";
import {
  revertConfirmDescription,
  revertOutcome,
  type CommitListRevertResult,
} from "./revert-action";

function RevertCommitButton({
  courseId,
  commit,
}: {
  courseId: string;
  commit: CommitHistoryRow;
}) {
  const fetcher = useFetcher<CommitListRevertResult>();
  const { confirm, dialog } = useConfirmDialog();
  const result = fetcher.state === "idle" ? fetcher.data : undefined;
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="h-6 px-2 text-xs"
        disabled={fetcher.state !== "idle"}
        onClick={() =>
          confirm({
            title: `Revert ${commit.name} (${commit.shortId})?`,
            description: revertConfirmDescription(commit.name),
            confirmLabel: "Revert through a Change Request",
            onConfirm: () => {
              void fetcher.submit(
                { intent: "revert", commitId: commit.id, confirmed: "yes" },
                { method: "post" }
              );
            },
          })
        }
      >
        {fetcher.state === "idle" ? "Revert" : "Reverting…"}
      </Button>
      {result !== undefined && (
        <span
          className={
            "refused" in result
              ? "basis-full text-destructive"
              : "basis-full text-green-500"
          }
        >
          {revertOutcome(result)}{" "}
          {"reverted" in result && (
            <Link
              className="underline"
              to={`/courses/${courseId}/change-requests/${result.reverted.changeRequestId}`}
            >
              Open the Change Request
            </Link>
          )}
        </span>
      )}
      {dialog}
    </>
  );
}

export function CommitHistoryPanel({
  courseId,
  commits,
}: {
  courseId: string;
  commits: ReadonlyArray<CommitHistoryRow>;
}) {
  if (commits.length === 0) return null;

  return (
    <div className="mb-8 rounded-lg border border-border p-4 space-y-2">
      <p className="font-medium">Commits</p>
      <p className="text-xs text-muted-foreground">
        Revert undoes one Commit and keeps everything after it, through a new
        Branch and a Change Request.
      </p>
      <ul className="space-y-1 text-sm">
        {commits.map((commit) => (
          <li key={commit.id} className="flex flex-wrap items-center gap-x-2">
            <span className="font-mono text-muted-foreground">
              {commit.shortId}
            </span>
            <span className="font-mono">{commit.name}</span>
            <span className="text-muted-foreground">by {commit.madeBy}</span>
            <span className="text-muted-foreground">
              {toDate(commit.createdAt).toLocaleString()}
            </span>
            <span className="text-muted-foreground">
              {describePublishStatus(commit.publishStatus)}
            </span>
            {commit.revertable && (
              <RevertCommitButton courseId={courseId} commit={commit} />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
