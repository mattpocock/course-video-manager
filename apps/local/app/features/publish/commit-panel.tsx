import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useState } from "react";
import { useFetcher } from "react-router";
import {
  decideCommitAction,
  type PublishPageCommitResult,
} from "./commit-action";

export function CommitPanel({
  description,
  publishRunning,
}: {
  description: string;
  publishRunning: boolean;
}) {
  const fetcher = useFetcher<PublishPageCommitResult>();
  const [name, setName] = useState("");
  const action = decideCommitAction({
    name,
    committing: fetcher.state !== "idle",
    publishRunning,
  });
  const result = fetcher.state === "idle" ? fetcher.data : undefined;

  return (
    <div className="mb-8 rounded-lg border border-border p-4 space-y-2">
      <Label htmlFor="commit-name" className="font-medium">
        Commit without publishing
      </Label>
      <p className="text-sm text-muted-foreground">
        Records the Draft as a named Commit, with the description above. Nothing
        is released, and the Draft stays as it is.
      </p>
      <div className="flex gap-2">
        <Input
          id="commit-name"
          placeholder="Commit name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          variant="outline"
          disabled={!action.enabled}
          onClick={() => {
            void fetcher.submit(
              { intent: "commit", name, description },
              { method: "post" }
            );
          }}
        >
          {action.label}
        </Button>
      </div>
      {result !== undefined && "committed" in result && (
        <p className="text-sm text-green-500">
          Committed {result.committed.name}.
        </p>
      )}
      {result !== undefined && "refused" in result && (
        <p className="text-sm text-destructive">{result.refused}</p>
      )}
    </div>
  );
}
