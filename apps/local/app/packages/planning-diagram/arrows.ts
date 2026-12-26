import type { CanvasFacts } from "./drift";
import type { LearningGoalDependency, PlanningState } from "./lib/types";

/** What the canvas must change so its goal arrows draw the store's dependencies. */
export interface ArrowPlan<ShapeId extends string = string> {
  /** Dependencies between two placed goals that no arrow draws yet. */
  missing: LearningGoalDependency[];
  /** Arrows between two live goals whose dependency the store doesn't have. */
  stale: ShapeId[];
}

const dependencyKey = (d: LearningGoalDependency) =>
  `${d.prerequisiteId}\u0000${d.dependentId}`;

/**
 * Which arrows between two goals there are comes from the Learning Goal
 * Dependencies; a stored one keeps its look (its bend). Pure: says which to
 * draw and which to take off. An arrow to a
 * deleted goal's box is left alone, so restoring the goal can read it.
 */
export function deriveArrows<ShapeId extends string>(
  canvas: CanvasFacts<ShapeId>,
  store: PlanningState
): ArrowPlan<ShapeId> {
  const live = new Set(store.goals.map((goal) => goal.id));
  const placed = new Set(canvas.boxes.map((box) => box.goalId));
  const stored = new Set(store.dependencies.map(dependencyKey));
  const drawn = new Set(canvas.arrows.map(dependencyKey));
  return {
    missing: store.dependencies.filter(
      (d) =>
        placed.has(d.prerequisiteId) &&
        placed.has(d.dependentId) &&
        !drawn.has(dependencyKey(d))
    ),
    stale: canvas.arrows
      .filter(
        (a) =>
          live.has(a.prerequisiteId) &&
          live.has(a.dependentId) &&
          !stored.has(dependencyKey(a))
      )
      .map((a) => a.arrowId),
  };
}
