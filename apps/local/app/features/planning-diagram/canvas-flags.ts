import {
  computePlanningFlags,
  planningFlagsInputOf,
} from "@/packages/planning-diagram/flags";
import type {
  LearningGoalDependency,
  PlanningState,
} from "@/packages/planning-diagram/store";

export type OrderViolationKind = "order-violation";

export const ORDER_VIOLATION_STYLES = {
  "order-violation": {
    label: "Order violation",
    pill: "bg-amber-400 text-zinc-950",
    dashed: "border-amber-400 text-amber-300",
    stroke: "#fbbf24",
  },
} as const satisfies Record<
  OrderViolationKind,
  { label: string; pill: string; dashed: string; stroke: string }
>;

export interface CanvasFlags<ArrowId> {
  goals: ReadonlyMap<string, readonly OrderViolationKind[]>;
  arrows: readonly { arrowId: ArrowId; kind: OrderViolationKind }[];
}

export const ORDER_VIOLATION_KINDS: readonly OrderViolationKind[] = [
  "order-violation",
];

export function canvasFlags<ArrowId>(
  state: PlanningState,
  arrows: readonly (LearningGoalDependency & { arrowId: ArrowId })[]
): CanvasFlags<ArrowId> {
  const goals = new Map<string, Set<OrderViolationKind>>();
  const flaggedDependencies = new Map<string, OrderViolationKind>();
  const dependencyKey = (prerequisiteId: string, dependentId: string) =>
    `${prerequisiteId}>${dependentId}`;
  for (const flag of computePlanningFlags(planningFlagsInputOf(state))) {
    if (flag.kind === "order-violation") {
      const kinds = goals.get(flag.goalId) ?? new Set<OrderViolationKind>();
      kinds.add(flag.kind);
      goals.set(flag.goalId, kinds);
      flaggedDependencies.set(
        dependencyKey(flag.prerequisiteId, flag.goalId),
        flag.kind
      );
    }
  }
  return {
    goals: new Map(
      [...goals].map(([goalId, kinds]) => [
        goalId,
        ORDER_VIOLATION_KINDS.filter((kind) => kinds.has(kind)),
      ])
    ),
    arrows: arrows.flatMap(({ arrowId, prerequisiteId, dependentId }) => {
      const kind = flaggedDependencies.get(
        dependencyKey(prerequisiteId, dependentId)
      );
      return kind ? [{ arrowId, kind }] : [];
    }),
  };
}
