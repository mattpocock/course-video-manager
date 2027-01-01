import type {
  LearningGoalDependency,
  PlanningGoal,
} from "@/packages/planning-diagram/store";

export interface Point {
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

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export function lessonSpots(
  lessons: readonly { id: string; sectionId: string }[],
  options: {
    size: (lessonId: string) => { w: number; h: number };
    gap: number;
    freeSpace: Point;
    sectionGoals: (sectionId: string) => Rect | null;
    occupied: readonly Rect[];
  }
): Map<string, Point> {
  const { gap } = options;
  const taken = [...options.occupied];
  const spots = new Map<string, Point>();
  for (const lesson of lessons) {
    const size = options.size(lesson.id);
    const goals = options.sectionGoals(lesson.sectionId);
    const spot: Rect = goals
      ? { x: goals.x, y: goals.y + goals.h + gap, ...size }
      : { ...options.freeSpace, ...size };
    for (;;) {
      const blocker = taken.find((rect) => overlaps(rect, spot));
      if (!blocker) break;
      spot.x = blocker.x + blocker.w + gap;
    }
    taken.push(spot);
    spots.set(lesson.id, { x: spot.x, y: spot.y });
  }
  return spots;
}

export function lessonInterior(
  goalIds: readonly string[],
  origin: Point,
  spacing: {
    boxWidth: number;
    boxHeight: number;
    gap: number;
    padding: number;
    header: number;
    columns: number;
    minSize: { w: number; h: number };
  },
  heightOf: (goalId: string) => number | undefined = () => undefined
): { positions: Map<string, Point>; size: { w: number; h: number } } {
  const { boxWidth, gap, padding, header, columns, minSize } = spacing;
  const positions = new Map<string, Point>();
  let y = header;
  for (let start = 0; start < goalIds.length; start += columns) {
    const row = goalIds.slice(start, start + columns);
    row.forEach((goalId, column) =>
      positions.set(goalId, {
        x: origin.x + padding + column * (boxWidth + gap),
        y: origin.y + y,
      })
    );
    y += Math.max(...row.map((id) => heightOf(id) ?? spacing.boxHeight)) + gap;
  }
  const used = Math.min(columns, goalIds.length);
  return {
    positions,
    size: {
      w: Math.max(
        minSize.w,
        2 * padding + used * boxWidth + Math.max(0, used - 1) * gap
      ),
      h: Math.max(minSize.h, goalIds.length === 0 ? 0 : y - gap + padding),
    },
  };
}
