import { useEffect, useRef, useState } from "react";
import { GitBranch, Pencil } from "lucide-react";
import { useFetcher, useLocation, useNavigate } from "react-router";
import type { BranchBar } from "@cvm/core/services/branch-bar";
import { withBranch } from "./branch-param";
import { announceBranchWrite } from "./branch-writes";

const branchesAction = (courseId: string) =>
  `/courses/${encodeURIComponent(courseId)}/branches`;

export function BranchName({
  bar,
  editing,
  onEdit,
  onDone,
  movesAddress,
}: {
  bar: BranchBar;
  editing: boolean;
  onEdit: () => void;
  onDone: () => void;
  movesAddress: boolean;
}) {
  if (editing) {
    return (
      <RenameInput bar={bar} onDone={onDone} movesAddress={movesAddress} />
    );
  }
  const name = (
    <span className="inline-flex items-center gap-1 font-semibold text-foreground">
      <GitBranch className="size-3.5" aria-hidden />
      <span aria-label="Branch">{bar.branch}</span>
    </span>
  );
  if (!bar.canRename) return name;
  return (
    <span className="group inline-flex items-center gap-1">
      <button type="button" onClick={onEdit} className="hover:underline">
        {name}
      </button>
      <button
        type="button"
        title="Rename Branch"
        onClick={onEdit}
        className="rounded p-0.5 opacity-0 hover:bg-foreground/10 focus-visible:opacity-100 group-hover:opacity-100"
      >
        <Pencil className="size-3" aria-hidden />
        <span className="sr-only">Rename Branch</span>
      </button>
    </span>
  );
}

function RenameInput({
  bar,
  onDone,
  movesAddress,
}: {
  bar: BranchBar;
  onDone: () => void;
  movesAddress: boolean;
}) {
  const [value, setValue] = useState(bar.branch);
  const sentName = useRef<string | null>(null);
  const fetcher = useFetcher<{ readonly error: string | null }>();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const error = fetcher.state === "idle" ? (fetcher.data?.error ?? null) : null;
  const renamed = fetcher.state === "idle" && fetcher.data?.error === null;

  useEffect(() => {
    const newName = sentName.current;
    if (!renamed || newName === null) return;
    sentName.current = null;
    if (movesAddress) {
      void navigate(withBranch(`${pathname}${search}`, newName), {
        replace: true,
      });
    }
    announceBranchWrite();
    onDone();
  }, [renamed, movesAddress, navigate, pathname, search, onDone]);

  const submit = () => {
    const newName = value.trim();
    if (newName === bar.branch || newName === "") return onDone();
    sentName.current = newName;
    void fetcher.submit(
      { intent: "rename", name: bar.branch, newName },
      { method: "post", action: branchesAction(bar.courseId) }
    );
  };

  return (
    <span className="relative inline-flex items-center gap-2">
      <GitBranch className="size-3.5 text-foreground" aria-hidden />
      <input
        aria-label="Branch name"
        autoFocus
        value={value}
        disabled={fetcher.state !== "idle"}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            onDone();
          }
        }}
        className="h-6 w-44 rounded border border-ring bg-background px-1.5 font-semibold text-foreground outline-none"
      />
      {error === null ? (
        <span className="text-muted-foreground">
          Enter to rename · Esc to cancel
        </span>
      ) : (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      )}
    </span>
  );
}
