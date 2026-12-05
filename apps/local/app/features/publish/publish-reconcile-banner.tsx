import type {
  InProgressPublish,
  ReconciledPublish,
} from "@/services/publish-reconcile.server";
import { AlertTriangle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";
import { toast } from "@/components/ui/toast";

type Reconciled = { reconciled?: ReconciledPublish };

export function PublishReconcileBanner({
  inProgress,
}: {
  inProgress: InProgressPublish | null;
}) {
  const fetcher = useFetcher<Reconciled>();
  const submitted = useRef(false);
  const [reconcilingName, setReconcilingName] = useState<string | null>(null);

  useEffect(() => {
    if (
      inProgress !== null &&
      inProgress.receiptState !== "unreadable" &&
      !submitted.current
    ) {
      submitted.current = true;
      setReconcilingName(inProgress.commitName);
      fetcher.submit({ intent: "reconcile" }, { method: "post" }).catch(() => {
        toast.error("Failed to reconcile the interrupted publish");
      });
    }
  }, [inProgress, fetcher]);

  if (reconcilingName !== null) {
    const outcome =
      fetcher.state === "idle" ? fetcher.data?.reconciled : undefined;
    if (outcome === undefined) {
      return (
        <div className="mb-8 rounded-lg border border-border p-4 text-sm">
          <span className="font-medium">
            Reconciling your interrupted publish of {reconcilingName}…
          </span>
        </div>
      );
    }
    if (outcome.publishStatus === "landed") {
      return (
        <div className="mb-8 rounded-lg border border-green-500/30 bg-green-500/5 p-4 text-sm">
          <span className="font-medium text-green-500">
            Publish finished — {outcome.name} is live.
          </span>
          <p className="text-muted-foreground mt-1">
            The last publish landed in Dropbox but was interrupted before it was
            recorded here. Its Publish Status is now landed.
          </p>
        </div>
      );
    }
    return (
      <div className="mb-8 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
        <div className="flex items-center gap-2 mb-2">
          <AlertTriangle className="w-5 h-5 text-amber-500" />
          <span className="text-sm font-medium text-amber-500">
            Your last publish ({outcome.name}) didn&apos;t finish
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          It never landed — the course.json receipt was never written, so
          consumers still see the previous release. Its Publish Status is now
          failed, and the Commit is kept: Publish it again below.
        </p>
      </div>
    );
  }

  if (inProgress === null) return null;

  return (
    <div className="mb-8 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
      <div className="flex items-center gap-2 mb-2">
        <AlertTriangle className="w-5 h-5 text-amber-500" />
        <span className="text-sm font-medium text-amber-500">
          An interrupted publish ({inProgress.commitName}) is still in progress
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        The Dropbox receipt (course.json) couldn&apos;t be read, so it is
        unknown whether that publish landed. It is left in progress: check the
        Dropbox mount and reload this page.
      </p>
    </div>
  );
}
