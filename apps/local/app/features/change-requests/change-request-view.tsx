import { shortCommitId } from "@cvm/core/services/commit-short-id";
import { Link, useFetcher } from "react-router";
import { ArrowLeft, GitMerge } from "lucide-react";
import type {
  ChangeRequestActionResult,
  ChangeRequestIntent,
  ChangeRequestPage,
} from "@cvm/core/services/change-request-page";
import type { PreviewNode } from "@cvm/core/services/change-request-preview";
import { toDate } from "@cvm/core/features/time/clock";
import { Button } from "@/components/ui/button";
import { withBranch } from "@/features/branch-bar/branch-param";

const dateOf = (at: Date) => toDate(at.valueOf()).toLocaleDateString();

const CHANGE_CLASS = {
  added: "text-green-600 dark:text-green-400",
  moved: "text-blue-600 dark:text-blue-400",
  changed: "text-amber-600 dark:text-amber-400",
} as const;

function PreviewTree({ nodes }: { nodes: readonly PreviewNode[] }) {
  if (nodes.length === 0) return null;
  return (
    <ul className="ml-4 list-none">
      {nodes.map((node) => (
        <li
          key={`${node.kind}:${node.lineageId}`}
          aria-label={`${node.kind} ${node.label}`}
          className="py-0.5"
        >
          <span className="text-muted-foreground">{node.kind}</span>{" "}
          {node.label}
          {node.change !== null && (
            <span className={`ml-2 text-xs ${CHANGE_CLASS[node.change]}`}>
              {node.change}
            </span>
          )}
          <PreviewTree nodes={node.children} />
        </li>
      ))}
    </ul>
  );
}

function Actions({ page }: { page: ChangeRequestPage }) {
  const fetcher = useFetcher<ChangeRequestActionResult>();
  const busy = fetcher.state !== "idle";
  const submit = (intent: ChangeRequestIntent) =>
    void fetcher.submit({ intent }, { method: "post" });
  const { changeRequest: cr } = page;
  if (cr.state !== "open") return null;
  const conflicting = page.conflicts.length > 0;
  return (
    <div className="mb-6 flex flex-col gap-2">
      <div className="flex items-center gap-2">
        {page.canMerge && (
          <Button
            disabled={busy || conflicting}
            onClick={() => submit("merge")}
          >
            <GitMerge className="mr-1 size-4" />
            Merge
          </Button>
        )}
        {page.canClose && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => submit("close")}
          >
            Close without merging
          </Button>
        )}
      </div>
      {!page.canMerge && (
        <p className="text-sm text-muted-foreground">
          Merging needs Can Merge on this Course.
        </p>
      )}
      {fetcher.data?.error && (
        <p role="alert" className="text-sm text-destructive">
          {fetcher.data.error}
        </p>
      )}
    </div>
  );
}

export function ChangeRequestView({ page }: { page: ChangeRequestPage }) {
  const { course, changeRequest: cr } = page;
  const courseUrl = `/courses/${encodeURIComponent(course.id)}`;
  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground">
      <div className="max-w-5xl p-8">
        <Link to={`${courseUrl}/branches`}>
          <Button variant="ghost" size="sm" className="mb-4">
            <ArrowLeft className="mr-2 size-4" />
            Branches of {course.name}
          </Button>
        </Link>
        <h1 className="mb-1 text-2xl font-bold">{cr.title}</h1>
        <p className="mb-2 text-sm text-muted-foreground">
          Change Request from Branch{" "}
          <Link
            to={withBranch(courseUrl, cr.branch)}
            className="font-medium hover:underline"
          >
            {cr.branch}
          </Link>{" "}
          into main, opened by {cr.author} on {dateOf(cr.createdAt)} ·{" "}
          <span aria-label="State">{cr.state}</span>
        </p>
        {cr.state === "merged" && (
          <p className="mb-2 text-sm">
            Merged by {cr.mergedBy ?? "unknown"} as{" "}
            <span className="font-mono">
              {cr.mergeCommit === null ? "" : shortCommitId(cr.mergeCommit)}
            </span>
            {cr.closedAt !== null && ` on ${dateOf(cr.closedAt)}`}.
          </p>
        )}
        {cr.state === "closed" && cr.closedAt !== null && (
          <p className="mb-2 text-sm">Closed on {dateOf(cr.closedAt)}.</p>
        )}
        {cr.description !== "" && (
          <p className="mb-4 whitespace-pre-wrap text-sm">{cr.description}</p>
        )}
        <Actions page={page} />
        {page.conflicts.length > 0 && (
          <section
            aria-label="Conflicts with main"
            className="mb-6 rounded border border-destructive/50 p-4 text-sm"
          >
            <h2 className="mb-2 font-semibold">Conflicts with main</h2>
            <p className="mb-2">
              main has moved in a way that conflicts with this Branch. Run
              Update from main on {cr.branch}, resolve its Conflicts there,
              Commit, then merge.
            </p>
            <ul className="list-disc pl-5">
              {page.conflicts.map((c, i) => (
                <li key={`${c.kind}:${c.lineageId}:${c.field}:${i}`}>
                  {c.kind} "{c.label}": {c.field} ({c.rule}): ours {c.ours},
                  main {c.theirs}
                </li>
              ))}
            </ul>
          </section>
        )}
        <section aria-label="Changes against main" className="mb-6">
          <h2 className="mb-2 text-lg font-semibold">
            Changes against main
            <Link
              to={`${courseUrl}/change-requests/${encodeURIComponent(cr.id)}/prototype?option=1`}
              className="ml-3 text-sm font-normal text-blue-600 hover:underline dark:text-blue-400"
            >
              Try the new layouts
            </Link>
          </h2>
          {page.changes.length === 0 ? (
            <p className="text-sm text-muted-foreground">No changes.</p>
          ) : (
            <ul className="list-disc pl-5 text-sm">
              {page.changes.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          )}
        </section>
        <section aria-label="Merged order" className="text-sm">
          <h2 className="mb-2 text-lg font-semibold">Merged order</h2>
          <p className="mb-2 text-muted-foreground">
            The Sections, Lessons, Videos and Clips main will hold after the
            merge, in order.
          </p>
          <PreviewTree nodes={page.preview} />
        </section>
      </div>
    </div>
  );
}
