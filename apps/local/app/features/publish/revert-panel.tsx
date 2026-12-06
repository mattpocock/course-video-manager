import { Button } from "@/components/ui/button";
import { useFetcher } from "react-router";
import { useConfirmDialog } from "@/features/action-menu/confirm-dialog";
import {
  decideRevertAction,
  type PublishPageRevertResult,
  type RevertTarget,
} from "./revert-action";

export const revertConfirmDescription = (target: RevertTarget) =>
  `This makes a new Commit, the new head, holding "${target.parentName}" as it was, and rewrites the Draft to match. What "${target.headName}" added is archived, what it archived is restored, and what it edited goes back. Videos whose Clips, Beats, Animatic, Chapters or Thumbnails it changed get "${target.parentName}"'s copies under new ids. Any tab still open on the old content is refused when it saves. Nothing is released until you Publish the new head.`;

export function RevertPanel({
  target,
  draftHasChanges,
  publishInProgress,
  publishRunning,
}: {
  target: RevertTarget | null;
  draftHasChanges: boolean;
  publishInProgress: boolean;
  publishRunning: boolean;
}) {
  const fetcher = useFetcher<PublishPageRevertResult>();
  const { confirm, dialog } = useConfirmDialog();
  const action = decideRevertAction({
    target,
    draftHasChanges,
    publishInProgress,
    publishRunning,
    reverting: fetcher.state !== "idle",
  });
  const result = fetcher.state === "idle" ? fetcher.data : undefined;
  if (target === null || action.kind === "hidden") return null;

  return (
    <div className="mb-8 rounded-lg border border-border p-4 space-y-2">
      <p className="font-medium">Revert the head Commit</p>
      <p className="text-sm text-muted-foreground">
        Undo {target.headName} with a new Commit that goes back to{" "}
        {target.parentName}. The Draft is rewritten to match, and nothing is
        released until you Publish.
      </p>
      <Button
        variant="outline"
        disabled={!action.enabled}
        onClick={() =>
          confirm({
            title: `Revert ${target.headName}?`,
            description: revertConfirmDescription(target),
            confirmLabel: "Revert and rewrite the Draft",
            onConfirm: () => {
              void fetcher.submit(
                { intent: "revert", commitId: target.headId, confirmed: "yes" },
                { method: "post" }
              );
            },
          })
        }
      >
        {action.label}
      </Button>
      {action.blocked !== null && (
        <p className="text-sm text-destructive">{action.blocked}</p>
      )}
      {result !== undefined && "reverted" in result && (
        <p className="text-sm text-green-500">
          Reverted: the head is now {result.reverted.name}.
        </p>
      )}
      {result !== undefined && "refused" in result && (
        <p className="text-sm text-destructive">{result.refused}</p>
      )}
      {dialog}
    </div>
  );
}
