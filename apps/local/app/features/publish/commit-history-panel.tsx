import { toDate } from "@/packages/clock";
import { describePublishStatus } from "./publish-action";
import type { CommitHistoryRow } from "./commit-history";

export function CommitHistoryPanel({
  commits,
}: {
  commits: ReadonlyArray<CommitHistoryRow>;
}) {
  if (commits.length === 0) return null;

  return (
    <div className="mb-8 rounded-lg border border-border p-4 space-y-2">
      <p className="font-medium">Commits</p>
      <ul className="space-y-1 text-sm">
        {commits.map((commit) => (
          <li key={commit.id} className="flex flex-wrap gap-x-2">
            <span className="font-mono">{commit.name}</span>
            <span className="text-muted-foreground">by {commit.madeBy}</span>
            <span className="text-muted-foreground">
              {toDate(commit.createdAt).toLocaleString()}
            </span>
            <span className="text-muted-foreground">
              {describePublishStatus(commit.publishStatus)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
