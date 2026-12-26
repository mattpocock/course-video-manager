import { useEffect, useState } from "react";
import { useFetcher } from "react-router";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { announceBranchWrite } from "@/features/branch-bar/branch-writes";
import {
  draftValue,
  shownValue,
  takesValue,
  type ConflictRow,
} from "./conflict-choice";

type Answer = { ok: true } | { ok: false; refused: string };

export function ConflictsView({
  branch,
  onMain,
  conflicts,
}: {
  branch: string;
  onMain: boolean;
  conflicts: readonly ConflictRow[];
}) {
  if (onMain) {
    return (
      <p className="text-sm text-muted-foreground">
        Conflicts live on a Branch, never on main: switch to a Branch to see its
        Conflicts.
      </p>
    );
  }
  const open = conflicts.filter((c) => c.resolution === null);
  const resolved = conflicts.filter((c) => c.resolution !== null);
  return (
    <div className="flex flex-col gap-6">
      {open.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No unresolved Conflicts on {branch}.
          {resolved.length > 0 &&
            " Commit the Branch to make the Merge Commit."}
        </p>
      ) : (
        <ul aria-label="Conflicts" className="flex flex-col gap-4">
          {open.map((conflict) => (
            <ConflictCard key={conflict.id} conflict={conflict} />
          ))}
        </ul>
      )}
      {resolved.length > 0 && (
        <section aria-label="Resolved">
          <h2 className="mb-2 text-sm font-medium">
            Resolved, waiting for the Commit
          </h2>
          <ul className="flex flex-col gap-1 text-sm">
            {resolved.map((conflict) => (
              <li key={conflict.id}>
                {conflict.label}
                <span className="text-muted-foreground">
                  {" "}
                  · {conflict.field}: took {conflict.resolution} ·{" "}
                  {shownValue(conflict.resolvedValue)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Side({ title, value }: { title: string; value: unknown }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="text-xs font-medium text-muted-foreground">{title}</div>
      <pre
        aria-label={title}
        className="mt-1 max-h-48 overflow-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap"
      >
        {shownValue(value)}
      </pre>
    </div>
  );
}

function ConflictCard({ conflict }: { conflict: ConflictRow }) {
  const fetcher = useFetcher<Answer>();
  const [value, setValue] = useState(() => draftValue(conflict.ours));
  const answer = fetcher.data;
  useEffect(() => {
    if (fetcher.state === "idle" && answer?.ok === true) announceBranchWrite();
  }, [fetcher.state, answer]);
  const busy = fetcher.state !== "idle";
  return (
    <li
      aria-label={`Conflict on ${conflict.label}`}
      className="rounded border p-3"
    >
      <div className="flex items-baseline gap-2">
        <span className="font-medium">{conflict.label}</span>
        <span className="text-xs text-muted-foreground">
          {conflict.kind} · {conflict.field} · {conflict.rule}
        </span>
      </div>
      <div className="mt-2 flex gap-3">
        <Side title="Base" value={conflict.base} />
        <Side title="Ours (this Branch)" value={conflict.ours} />
        <Side title="Theirs (main)" value={conflict.theirs} />
      </div>
      <fetcher.Form method="post" className="mt-3 flex gap-2">
        <input type="hidden" name="conflictId" value={conflict.id} />
        <Button
          type="submit"
          name="take"
          value="ours"
          size="sm"
          disabled={busy}
        >
          Keep ours
        </Button>
        <Button
          type="submit"
          name="take"
          value="theirs"
          size="sm"
          variant="secondary"
          disabled={busy}
        >
          Take theirs
        </Button>
      </fetcher.Form>
      {takesValue(conflict) && (
        <fetcher.Form method="post" className="mt-3 flex flex-col gap-2">
          <input type="hidden" name="conflictId" value={conflict.id} />
          <Textarea
            name="value"
            aria-label="Your own value (JSON)"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="font-mono text-xs"
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={busy}
            className="self-start"
          >
            Use this value
          </Button>
        </fetcher.Form>
      )}
      {answer?.ok === false && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {answer.refused}
        </p>
      )}
    </li>
  );
}
