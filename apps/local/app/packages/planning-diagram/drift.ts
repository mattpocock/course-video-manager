import type {
  LearningGoalDependency,
  PlanningGoal,
  PlanningLesson,
  PlanningState,
} from "./lib/types";

/** What a Planning Diagram's canvas says about the goal graph. */
export interface CanvasFacts<ShapeId extends string = string> {
  /** Every learning-goal box, with the title it last showed as accepted. */
  boxes: readonly { shapeId: ShapeId; goalId: string; seenTitle: string }[];
  /** Every Lesson box, with the title it last showed. */
  lessonBoxes: readonly {
    shapeId: ShapeId;
    lessonId: string;
    seenTitle: string;
  }[];
  /** Only the arrows with both ends bound to learning-goal boxes. */
  arrows: readonly {
    arrowId: ShapeId;
    prerequisiteId: string;
    dependentId: string;
  }[];
}

export type InvalidArrowReason = "goal-deleted" | "dependency-deleted";

/** Where the canvas and the store disagree, after the store changed elsewhere. */
export interface DriftReport<ShapeId extends string = string> {
  /** Goals with no box: the unplaced tray, in the store's order. */
  unplacedGoals: PlanningGoal[];
  /** Store dependencies between two placed boxes that no arrow draws. */
  ghostDependencies: LearningGoalDependency[];
  /** Boxes whose goal the store no longer has. */
  deletedGoalBoxes: { shapeId: ShapeId; goalId: string }[];
  /** Arrows naming a deleted goal, or a dependency the store doesn't have. */
  invalidArrows: {
    arrowId: ShapeId;
    reason: InvalidArrowReason;
    dependency: LearningGoalDependency;
  }[];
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
  /**
   * Lesson boxes whose Lesson's title changed since the box last showed it.
   * Unlike a goal's, the box takes the new title without asking.
   */
  renamedLessonBoxes: {
    shapeId: ShapeId;
    lessonId: string;
    title: string;
    seenTitle: string;
  }[];
}

const dependencyKey = (d: LearningGoalDependency) =>
  `${d.prerequisiteId}\u0000${d.dependentId}`;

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
  const stored = new Set(store.dependencies.map(dependencyKey));
  const drawn = new Set(
    canvas.arrows.map((a) =>
      dependencyKey({
        prerequisiteId: a.prerequisiteId,
        dependentId: a.dependentId,
      })
    )
  );

  return {
    unplacedGoals: store.goals.filter((goal) => !placed.has(goal.id)),
    ghostDependencies: store.dependencies.filter(
      (d) =>
        placed.has(d.prerequisiteId) &&
        placed.has(d.dependentId) &&
        !drawn.has(dependencyKey(d))
    ),
    deletedGoalBoxes: canvas.boxes
      .filter((b) => !goals.has(b.goalId))
      .map(({ shapeId, goalId }) => ({ shapeId, goalId })),
    invalidArrows: canvas.arrows.flatMap(
      ({ arrowId, prerequisiteId, dependentId }) => {
        const dependency = { prerequisiteId, dependentId };
        const reason: InvalidArrowReason | null =
          !goals.has(prerequisiteId) || !goals.has(dependentId)
            ? "goal-deleted"
            : stored.has(dependencyKey(dependency))
              ? null
              : "dependency-deleted";
        return reason ? [{ arrowId, reason, dependency }] : [];
      }
    ),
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
    renamedLessonBoxes: canvas.lessonBoxes.flatMap(
      ({ shapeId, lessonId, seenTitle }) => {
        const lesson = lessons.get(lessonId);
        if (!lesson || lesson.title === seenTitle) return [];
        return [{ shapeId, lessonId, title: lesson.title, seenTitle }];
      }
    ),
  };
}
