import { ChevronDown, GitBranch, Lock } from "lucide-react";
import { Link, useLocation } from "react-router";
import type { BranchBar as BranchBarData } from "@cvm/core/services/branch-bar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  coursePageHref,
  switchHref,
  type BranchBarAddress,
} from "./branch-href";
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
        <BranchBarBody bar={bar} switcher={switcher} />
      )}
    </div>
  );
}

function BranchBarBody({
  bar,
  switcher,
}: {
  bar: BranchBarData;
  switcher: boolean;
}) {
  const { pathname } = useLocation();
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
        {bar.param === null && !bar.readOnly && (
          <span className="font-normal text-muted-foreground">· Draft</span>
        )}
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
      {switcher && (
        <DropdownMenu>
          <DropdownMenuTrigger className="ml-auto inline-flex items-center gap-1 rounded px-2 py-0.5 hover:bg-foreground/10">
            Switch Branch
            <ChevronDown className="size-3" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {bar.options.map((option) => (
              <DropdownMenuItem key={option.param ?? ""} asChild>
                <Link
                  to={switchHref(bar, option, pathname)}
                  aria-current={option.current ? "page" : undefined}
                  className={cn(option.current && "font-semibold")}
                >
                  <GitBranch className="size-3.5" aria-hidden />
                  {option.label}
                </Link>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );
}
