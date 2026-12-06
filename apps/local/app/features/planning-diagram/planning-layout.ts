import type {
  LearningGoalDependency,
  PlanningGoal,
} from "@/packages/planning-diagram/store";

interface Point {
  x: number;
  y: number;
}

export function layeredLayout(
  goals: readonly PlanningGoal[],
  dependencies: readonly LearningGoalDependency[],
  spacing: {
    columnGap: number;
    rowGap: number;
    boxWidth: number;
    boxHeight: number;
  },
  heightOf: (goalId: string) => number | undefined = () => undefined
): Map<string, Point> {
  const prerequisites = new Map<string, string[]>();
  for (const { prerequisiteId, dependentId } of dependencies) {
    prerequisites.set(dependentId, [
      ...(prerequisites.get(dependentId) ?? []),
      prerequisiteId,
    ]);
  }
  const depths = new Map<string, number>();
  const depthOf = (goalId: string, visiting: Set<string>): number => {
    const known = depths.get(goalId);
    if (known !== undefined) return known;
    if (visiting.has(goalId)) return 0;
    visiting.add(goalId);
    const depth = Math.max(
      0,
      ...(prerequisites.get(goalId) ?? []).map(
        (id) => depthOf(id, visiting) + 1
      )
    );
    visiting.delete(goalId);
    depths.set(goalId, depth);
    return depth;
  };
  const nextY = new Map<number, number>();
  const positions = new Map<string, Point>();
  for (const goal of goals) {
    const depth = depthOf(goal.id, new Set());
    const y = nextY.get(depth) ?? 0;
    const height = heightOf(goal.id) ?? spacing.boxHeight;
    nextY.set(depth, y + height + spacing.rowGap);
    positions.set(goal.id, {
      x: depth * (spacing.boxWidth + spacing.columnGap),
      y,
    });
  }
  return positions;
}

export function columnLayout(
  goalIds: readonly string[],
  origin: Point,
  spacing: { rowGap: number; boxHeight: number },
  heightOf: (goalId: string) => number | undefined = () => undefined
): Map<string, Point> {
  const positions = new Map<string, Point>();
  let y = origin.y;
  for (const goalId of goalIds) {
    positions.set(goalId, { x: origin.x, y });
    y += (heightOf(goalId) ?? spacing.boxHeight) + spacing.rowGap;
  }
  return positions;
}
