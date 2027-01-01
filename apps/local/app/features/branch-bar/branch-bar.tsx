import { useCallback, useState } from "react";
import { ChevronDown, GitBranch, Lock, Pencil, Settings2 } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router";
import type { BranchBar as BranchBarData } from "@cvm/core/services/branch-bar";
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ActionMenuContent } from "@/features/action-menu/action-menu";
import {
  ChangeRequestLink,
  OpenChangeRequest,
} from "@/features/change-requests/open-change-request";
import { cn } from "@/lib/utils";
import {
  branchesPageHref,
  coursePageHref,
  switchHref,
  type BranchBarAddress,
} from "./branch-href";
import { CommitBranch, ConflictsChip } from "./commit-branch";
import { NameYourBranch } from "./name-your-branch";
import { BranchName } from "./rename-branch";
import { useBranchBar } from "./use-branch-bar";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function BranchBar({
  address,
  switcher = true,
  className,
}: {
  address: BranchBarAddress;
  switcher?: boolean;
  className?: string;
}) {
  const bar = useBranchBar(address);
  if (bar === null) return null;
  return (
    <div
      role="region"
      aria-label="Branch Bar"
      className={cn(
        "flex h-8 shrink-0 items-center gap-2 border-b px-3 text-xs",
        bar?.readOnly
          ? "border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300"
          : "border-border bg-muted/40 text-muted-foreground",
        className
      )}
    >
      {bar === undefined ? (
        <span>Reading the Branch…</span>
      ) : (
        <BranchBarBody
          bar={bar}
          switcher={switcher}
          nameBranch={address.kind === "course"}
          movesAddress={address.kind === "course"}
        />
      )}
    </div>
  );
}

const nextStepIsCommit = (bar: BranchBarData) =>
  bar.canCommit &&
  ((bar.uncommittedChanges ?? 0) > 0 || (bar.unresolvedConflicts ?? 0) > 0);

function ChangeRequestAction({ bar }: { bar: BranchBarData }) {
  if (bar.changeRequest !== null) {
    return (
      <ChangeRequestLink
        courseId={bar.courseId}
        changeRequest={bar.changeRequest}
        className="inline-flex max-w-64 items-center gap-1.5 truncate font-medium"
      >
        <span className="rounded bg-green-500/15 px-1.5 py-px text-[10px] font-semibold uppercase text-green-700 dark:text-green-400">
          {bar.changeRequest.state}
        </span>
      </ChangeRequestLink>
    );
  }
  if ((bar.commitsAhead ?? 0) === 0) return null;
  return (
    <OpenChangeRequest
      courseId={bar.courseId}
      branch={bar.branch}
      commitsAhead={bar.commitsAhead ?? 0}
      uncommittedChanges={bar.uncommittedChanges ?? 0}
      variant={nextStepIsCommit(bar) ? "outline" : "default"}
      className="h-6 px-2 text-xs"
    />
  );
}

function BranchWork({ bar }: { bar: BranchBarData }) {
  const ahead = bar.changeRequest === null ? (bar.commitsAhead ?? 0) : 0;
  return (
    <>
      <span aria-label="Uncommitted changes">
        {plural(bar.uncommittedChanges ?? 0, "uncommitted change")}
      </span>
      <ConflictsChip bar={bar} />
      {bar.canCommit && <CommitBranch bar={bar} />}
      {ahead > 0 && (
        <>
          <span aria-hidden>·</span>
          <span aria-label="Commits ahead of main">
            {plural(ahead, "Commit")} ahead
          </span>
        </>
      )}
      <ChangeRequestAction bar={bar} />
    </>
  );
}

function BranchBarBody({
  bar,
  switcher,
  nameBranch,
  movesAddress,
}: {
  bar: BranchBarData;
  switcher: boolean;
  nameBranch: boolean;
  movesAddress: boolean;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [renaming, setRenaming] = useState(false);
  const doneRenaming = useCallback(() => setRenaming(false), []);
  return (
    <>
      <Link
        to={coursePageHref(bar)}
        className="max-w-64 truncate font-medium hover:underline"
      >
        {bar.courseName}
      </Link>
      <span aria-hidden>·</span>
      <BranchName
        bar={bar}
        editing={renaming}
        onEdit={() => setRenaming(true)}
        onDone={doneRenaming}
        movesAddress={movesAddress}
      />
      {bar.head !== null && (
        <span
          aria-label="Head Commit"
          title={`${bar.head.shortId} ${bar.head.summary}`}
          className="font-mono"
        >
          {bar.head.shortId}
        </span>
      )}
      <span aria-hidden>·</span>
      {bar.readOnly ? (
        <span className="inline-flex items-center gap-1">
          <Lock className="size-3" aria-hidden />
          Read-only: switch to a Branch to edit
        </span>
      ) : (
        <BranchWork bar={bar} />
      )}
      {bar.readOnly && nameBranch && (
        <NameYourBranch on={{ kind: "course", courseId: bar.courseId }} />
      )}
      {switcher && (
        <DropdownMenu>
          <DropdownMenuTrigger className="ml-auto inline-flex items-center gap-1 rounded px-2 py-0.5 hover:bg-foreground/10">
            Switch Branch
            <ChevronDown className="size-3" aria-hidden />
          </DropdownMenuTrigger>
          <ActionMenuContent
            menu="dropdown"
            align="end"
            groups={{
              open: bar.options.map((option) => ({
                label: option.label,
                icon: GitBranch,
                checked: option.current,
                onSelect: () =>
                  void navigate(switchHref(bar, option, pathname)),
              })),
              edit: [
                ...(bar.canRename
                  ? [
                      {
                        label: "Rename Branch",
                        icon: Pencil,
                        onSelect: () => setRenaming(true),
                      },
                    ]
                  : []),
                {
                  label: "Manage Branches",
                  icon: Settings2,
                  onSelect: () => void navigate(branchesPageHref(bar)),
                },
              ],
            }}
          />
        </DropdownMenu>
      )}
    </>
  );
}
