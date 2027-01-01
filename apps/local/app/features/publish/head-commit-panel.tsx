import { Button } from "@/components/ui/button";
import Markdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import type { PublishStatus } from "@cvm/core/services/commit";
import {
  decideHeadPublishAction,
  describePublishStatus,
} from "./publish-action";

export interface HeadCommit {
  readonly id: string;
  readonly shortId: string;
  readonly name: string;
  readonly description: string;
  readonly publishStatus: PublishStatus;
  readonly lintCount: {
    readonly withTodo: number;
    readonly withoutTodo: number;
  };
  readonly activeClipMockupVideos: {
    readonly withTodo: ReadonlyArray<{ readonly title: string }>;
    readonly withoutTodo: ReadonlyArray<{ readonly title: string }>;
  };
  readonly preview: {
    readonly liveName: string | null;
    readonly changelog: string;
  } | null;
}

export function HeadCommitPanel({
  head,
  includeTodoLessons,
  publishInProgress,
  autofillRunning,
  publishRunning,
  onPublish,
}: {
  head: HeadCommit | null;
  includeTodoLessons: boolean;
  publishInProgress: boolean;
  autofillRunning: boolean;
  publishRunning: boolean;
  onPublish: (head: HeadCommit) => void;
}) {
  const action = decideHeadPublishAction({
    head:
      head === null
        ? null
        : {
            name: head.name,
            lintCount: includeTodoLessons
              ? head.lintCount.withTodo
              : head.lintCount.withoutTodo,
            activeClipMockupVideos: includeTodoLessons
              ? head.activeClipMockupVideos.withTodo
              : head.activeClipMockupVideos.withoutTodo,
          },
    publishInProgress,
    autofillRunning,
    publishRunning,
  });
  if (head === null || action.kind === "hidden") return null;

  return (
    <div className="mb-8 rounded-lg border border-border p-4 space-y-2">
      <p className="font-medium">Publish the head Commit</p>
      <p className="text-sm text-muted-foreground">
        <span className="font-mono">{head.shortId}</span> {head.name}
        {head.description ? ` — ${head.description.replace(/\.$/, "")}` : ""}.
        Releases this Commit as it stands: no new Commit, and no Autofill.
      </p>
      <p className="text-sm">
        Publish Status:{" "}
        <span
          className={
            head.publishStatus === "failed" ? "text-destructive" : undefined
          }
        >
          {describePublishStatus(head.publishStatus)}
        </span>
      </p>
      <Button
        variant="outline"
        onClick={() => onPublish(head)}
        disabled={!action.enabled}
      >
        {action.label}
      </Button>
      {action.blocked !== null && (
        <p className="text-sm text-destructive">{action.blocked}</p>
      )}
      {head.preview !== null && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            {head.preview.liveName === null
              ? "What this release changes: nothing is live yet"
              : `What this release changes since ${head.preview.liveName}, the live Commit`}
          </summary>
          <div className="prose prose-sm dark:prose-invert max-w-none mt-2">
            <Markdown rehypePlugins={[rehypeRaw]}>
              {head.preview.changelog}
            </Markdown>
          </div>
        </details>
      )}
    </div>
  );
}
