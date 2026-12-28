import { cn } from "@/lib/utils";
import {
  ORDER_VIOLATION_STYLES,
  type OrderViolationKind,
} from "./canvas-flags";
import type { GoalOrderFlagPreview } from "./order-flag-preview";

const PILL =
  "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap no-underline";

export function OrderFlagPills({
  kinds,
  preview,
}: {
  kinds: readonly OrderViolationKind[];
  preview: GoalOrderFlagPreview | undefined;
}) {
  return (
    <>
      {kinds.map((kind) => {
        const { label, pill } = ORDER_VIOLATION_STYLES[kind];
        return preview?.cleared.includes(kind) ? (
          <del
            key={kind}
            title={`${label}: this move clears it`}
            className={cn(PILL, pill, "line-through opacity-50")}
          >
            {label}
          </del>
        ) : (
          <span key={kind} className={cn(PILL, pill)}>
            {label}
          </span>
        );
      })}
      {preview?.added.map((kind) => {
        const { label, dashed } = ORDER_VIOLATION_STYLES[kind];
        return (
          <ins
            key={`added-${kind}`}
            title={`${label}: this move adds it`}
            className={cn(PILL, "border-[1.5px] border-dashed", dashed)}
          >
            + {label}
          </ins>
        );
      })}
    </>
  );
}
