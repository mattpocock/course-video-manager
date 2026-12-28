import { ChevronDown, GitBranch, Lock, Settings2 } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router";
import type { BranchBar as BranchBarData } from "@cvm/core/services/branch-bar";
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ActionMenuContent } from "@/features/action-menu/action-menu";
import { cn } from "@/lib/utils";
import {
  branchesPageHref,
  coursePageHref,
  switchHref,
  type BranchBarAddress,
} from "./branch-href";
import { NameYourBranch } from "./name-your-branch";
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
        />
      )}
    </div>
  );
}

function BranchBarBody({
  bar,
  switcher,
  nameBranch,
}: {
  bar: BranchBarData;
  switcher: boolean;
  nameBranch: boolean;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <Link
        to={coursePageHref(bar)}
        className="max-w-64 truncate font-medium hover:underline"
      >
        {bar.courseName}
      </Link>
      <span aria-hidden>·</span>
      <span className="inline-flex items-center gap-1 font-semibold text-foreground">
        <GitBranch className="size-3.5" aria-hidden />
        <span aria-label="Branch">{bar.branch}</span>
      </span>
      <span aria-hidden>·</span>
      {bar.readOnly ? (
        <span className="inline-flex items-center gap-1">
          <Lock className="size-3" aria-hidden />
          Read-only: switch to a Branch to edit
        </span>
      ) : (
        <span aria-label="Uncommitted changes">
          {plural(bar.uncommittedChanges ?? 0, "uncommitted change")}
        </span>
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
