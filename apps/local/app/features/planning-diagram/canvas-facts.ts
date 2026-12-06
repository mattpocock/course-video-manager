import type { Editor, TLShapeId } from "tldraw";
import type { CanvasFacts } from "@/packages/planning-diagram/drift";
import {
  computeAmbiguityFlags,
  type AmbiguityFlag,
  type PlanningGeometry,
} from "@/packages/planning-diagram/flags";
import type {
  LearningGoalDependency,
  PlanningState,
} from "@/packages/planning-diagram/store";
import {
  isLearningGoalShape,
  type LearningGoalShape,
} from "./learning-goal-shape-type";
import { isLessonShape, type LessonShape } from "./lesson-shape-type";

export function goalBoxes(editor: Editor): LearningGoalShape[] {
  return editor.getCurrentPageShapes().filter(isLearningGoalShape);
}

export function lessonBoxes(editor: Editor): LessonShape[] {
  return editor.getCurrentPageShapes().filter(isLessonShape);
}

export function arrowDependency(
  editor: Editor,
  arrowId: TLShapeId
): LearningGoalDependency | null {
  const arrow = editor.getShape(arrowId);
  if (arrow?.type !== "arrow") return null;
  let prerequisiteId: string | null = null;
  let dependentId: string | null = null;
  for (const binding of editor.getBindingsFromShape(arrow, "arrow")) {
    const target = editor.getShape(binding.toId);
    if (!isLearningGoalShape(target)) continue;
    if (binding.props.terminal === "start")
      prerequisiteId = target.props.goalId;
    else dependentId = target.props.goalId;
  }
  if (prerequisiteId === null || dependentId === null) return null;
  if (prerequisiteId === dependentId) return null;
  return { prerequisiteId, dependentId };
}

export function arrowSelfGoal(
  editor: Editor,
  arrowId: TLShapeId
): string | null {
  const arrow = editor.getShape(arrowId);
  if (arrow?.type !== "arrow") return null;
  const goals = editor.getBindingsFromShape(arrow, "arrow").flatMap((b) => {
    const target = editor.getShape(b.toId);
    return isLearningGoalShape(target) ? [target.props.goalId] : [];
  });
  const [first, second] = goals;
  return goals.length === 2 && first === second ? (first ?? null) : null;
}

export function readCanvasFacts(editor: Editor): CanvasFacts<TLShapeId> {
  const shapes = editor.getCurrentPageShapes();
  return {
    boxes: shapes.filter(isLearningGoalShape).map((box) => ({
      shapeId: box.id,
      goalId: box.props.goalId,
      seenTitle: box.props.seenTitle,
    })),
    lessonBoxes: shapes.filter(isLessonShape).map((box) => ({
      shapeId: box.id,
      lessonId: box.props.lessonId,
    })),
    arrows: shapes.flatMap((shape) => {
      if (shape.type !== "arrow") return [];
      const dependency = arrowDependency(editor, shape.id);
      return dependency ? [{ arrowId: shape.id, ...dependency }] : [];
    }),
  };
}

export function readCanvasGeometry(editor: Editor): PlanningGeometry {
  return {
    goals: goalBoxes(editor).flatMap((box) => {
      const bounds = editor.getShapePageBounds(box);
      return bounds
        ? [{ goalId: box.props.goalId, center: bounds.center }]
        : [];
    }),
    lessons: lessonBoxes(editor).flatMap((box) => {
      const bounds = editor.getShapePageBounds(box);
      return bounds
        ? [
            {
              lessonId: box.props.lessonId,
              box: { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h },
            },
          ]
        : [];
    }),
  };
}

export function readAmbiguityFlags(
  editor: Editor,
  state: PlanningState
): AmbiguityFlag[] {
  return computeAmbiguityFlags(state, readCanvasGeometry(editor));
}
