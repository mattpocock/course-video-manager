import type { PlanningGoal, PlanningLesson, PlanningState } from "./lib/types";

/** What a Planning Diagram's canvas says about the goal graph. */
export interface CanvasFacts<ShapeId extends string = string> {
  /** Every learning-goal box, with the title it last showed as accepted. */
  boxes: readonly { shapeId: ShapeId; goalId: string; seenTitle: string }[];
  /** Every Lesson box. */
  lessonBoxes: readonly { shapeId: ShapeId; lessonId: string }[];
  /** Only the arrows with both ends bound to learning-goal boxes. */
  arrows: readonly {
    arrowId: ShapeId;
    prerequisiteId: string;
    dependentId: string;
  }[];
}

/**
 * Where the canvas and the store disagree, after the store changed elsewhere.
 * Arrows between two goals never disagree: they are drawn from the
 * dependencies (see `deriveArrows`).
 */
export interface DriftReport<ShapeId extends string = string> {
  /** Goals with no box: the unplaced tray, in the store's order. */
  unplacedGoals: PlanningGoal[];
  /** Boxes whose goal the store no longer has. */
  deletedGoalBoxes: { shapeId: ShapeId; goalId: string }[];
  /** Boxes whose goal's title changed since the box last accepted it. */
  renamedBoxes: {
    shapeId: ShapeId;
    goalId: string;
    title: string;
    seenTitle: string;
  }[];
  /** Live Lessons with no box, in the store's order. */
  unplacedLessons: PlanningLesson[];
  /** Lesson boxes whose Lesson the store no longer has (archived). */
  deletedLessonBoxes: { shapeId: ShapeId; lessonId: string }[];
}

/**
 * Compares a Planning Diagram's canvas with its store. Pure: the same canvas
 * and store always give the same report, and neither is changed.
 */
export function computeDrift<ShapeId extends string>(
  canvas: CanvasFacts<ShapeId>,
  store: PlanningState
): DriftReport<ShapeId> {
  const goals = new Map(store.goals.map((goal) => [goal.id, goal]));
  const lessons = new Map(store.lessons.map((lesson) => [lesson.id, lesson]));
  const placedLessons = new Set(canvas.lessonBoxes.map((b) => b.lessonId));
  const placed = new Set(canvas.boxes.map((b) => b.goalId));

  return {
    unplacedGoals: store.goals.filter((goal) => !placed.has(goal.id)),
    deletedGoalBoxes: canvas.boxes
      .filter((b) => !goals.has(b.goalId))
      .map(({ shapeId, goalId }) => ({ shapeId, goalId })),
    renamedBoxes: canvas.boxes.flatMap(({ shapeId, goalId, seenTitle }) => {
      const goal = goals.get(goalId);
      if (!goal || goal.title === seenTitle) return [];
      return [{ shapeId, goalId, title: goal.title, seenTitle }];
    }),
    unplacedLessons: store.lessons.filter(
      (lesson) => !placedLessons.has(lesson.id)
    ),
    deletedLessonBoxes: canvas.lessonBoxes
      .filter((b) => !lessons.has(b.lessonId))
      .map(({ shapeId, lessonId }) => ({ shapeId, lessonId })),
  };
}
