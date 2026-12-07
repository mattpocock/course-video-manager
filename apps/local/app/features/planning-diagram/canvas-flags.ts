import {
  computePlanningFlags,
  planningFlagsInputOf,
} from "@/packages/planning-diagram/flags";
import type {
  LearningGoalDependency,
  PlanningState,
} from "@/packages/planning-diagram/store";

export type OrderFlagKind = "lesson-order" | "section-order";

export const ORDER_FLAG_STYLES = {
  "lesson-order": {
    label: "Lesson order",
    pill: "bg-amber-400 text-zinc-950",
    stroke: "#fbbf24",
  },
  "section-order": {
    label: "Section order",
    pill: "bg-fuchsia-600 text-white",
    stroke: "#c026d3",
  },
} as const satisfies Record<
  OrderFlagKind,
  { label: string; pill: string; stroke: string }
>;

export interface CanvasFlags<ArrowId> {
  goals: ReadonlyMap<string, readonly OrderFlagKind[]>;
  arrows: readonly { arrowId: ArrowId; kind: OrderFlagKind }[];
  mismatchedLessons: ReadonlySet<string>;
}

const ORDER: readonly OrderFlagKind[] = ["lesson-order", "section-order"];

export function canvasFlags<ArrowId>(
  state: PlanningState,
  arrows: readonly (LearningGoalDependency & { arrowId: ArrowId })[]
): CanvasFlags<ArrowId> {
  const goals = new Map<string, Set<OrderFlagKind>>();
  const flaggedDependencies = new Map<string, OrderFlagKind>();
  const mismatchedLessons = new Set<string>();
  const dependencyKey = (prerequisiteId: string, dependentId: string) =>
    `${prerequisiteId}>${dependentId}`;
  for (const flag of computePlanningFlags(planningFlagsInputOf(state))) {
    if (flag.kind === "lesson-dependency-mismatch") {
      mismatchedLessons.add(flag.lessonId);
    } else if (flag.kind === "lesson-order" || flag.kind === "section-order") {
      const kinds = goals.get(flag.goalId) ?? new Set<OrderFlagKind>();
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
        ORDER.filter((kind) => kinds.has(kind)),
      ])
    ),
    arrows: arrows.flatMap(({ arrowId, prerequisiteId, dependentId }) => {
      const kind = flaggedDependencies.get(
        dependencyKey(prerequisiteId, dependentId)
      );
      return kind ? [{ arrowId, kind }] : [];
    }),
    mismatchedLessons,
  };
}
