import type { Editor, TLShapeId } from "tldraw";
import type { PlanningState } from "@/packages/planning-diagram/store";
import { goalBoxes, lessonBoxes } from "./canvas-facts";
import { spotsInsideLessons } from "./goal-spots-in-lessons";
import type { LearningGoalShape } from "./learning-goal-shape-type";
import type { LessonShape } from "./lesson-shape-type";
import type { Rect } from "./planning-layout";

interface Size {
  w: number;
  h: number;
}

interface Point {
  x: number;
  y: number;
}

export function clampIntoLessonBox(
  spot: Point,
  goal: Size,
  lesson: Size
): Point {
  const clamp = (value: number, max: number) =>
    Math.max(0, Math.min(value, max));
  return {
    x: clamp(spot.x, lesson.w - goal.w),
    y: clamp(spot.y, lesson.h - goal.h),
  };
}

const rectOf = (editor: Editor, shapeId: TLShapeId): Rect | undefined => {
  const bounds = editor.getShapePageBounds(shapeId);
  return bounds
    ? { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h }
    : undefined;
};

export function lessonBoxesByLesson(
  editor: Editor
): ReadonlyMap<string, LessonShape> {
  const boxes = new Map<string, LessonShape>();
  for (const box of lessonBoxes(editor)) {
    if (!boxes.has(box.props.lessonId)) boxes.set(box.props.lessonId, box);
  }
  return boxes;
}

interface Misplaced {
  box: LearningGoalShape;
  target: LessonShape | undefined;
}

const centreInside = (editor: Editor, box: TLShapeId, lessonBox: TLShapeId) => {
  const centre = editor.getShapePageBounds(box)?.center;
  return (
    centre !== undefined &&
    editor.getShapePageBounds(lessonBox)?.containsPoint(centre) === true
  );
};

export function misplacedGoalBoxes(
  editor: Editor,
  state: PlanningState,
  only?: ReadonlySet<string>
): Misplaced[] {
  const pageId = editor.getCurrentPageId();
  const boxes = lessonBoxesByLesson(editor);
  const lessonOf = new Map(state.goals.map((g) => [g.id, g.lessonId]));
  return goalBoxes(editor).flatMap((box) => {
    const { goalId } = box.props;
    if (only && !only.has(goalId)) return [];
    if (!lessonOf.has(goalId)) return [];
    const lessonId = lessonOf.get(goalId) ?? null;
    const target = lessonId === null ? undefined : boxes.get(lessonId);
    if (box.parentId !== pageId) return [{ box, target }];
    return target && !centreInside(editor, box.id, target.id)
      ? [{ box, target }]
      : [];
  });
}

export function containGoals(
  editor: Editor,
  state: PlanningState,
  newBoxes: ReadonlySet<TLShapeId>,
  only?: ReadonlySet<string>
) {
  const pageId = editor.getCurrentPageId();
  const strays = new Map<string, LearningGoalShape[]>();
  for (const misplaced of misplacedGoalBoxes(editor, state, only)) {
    const { target } = misplaced;
    if (misplaced.box.parentId !== pageId)
      editor.reparentShapes([misplaced.box.id], pageId);
    const box = editor.getShape<LearningGoalShape>(misplaced.box.id);
    if (!box || !target || centreInside(editor, box.id, target.id)) continue;
    const from = lessonBoxes(editor).find(
      (lesson) =>
        lesson.id !== target.id && centreInside(editor, box.id, lesson.id)
    );
    if (from) {
      const spot = clampIntoLessonBox(
        { x: box.x - from.x, y: box.y - from.y },
        box.props,
        target.props
      );
      editor.updateShape({
        id: box.id,
        type: box.type,
        x: target.x + spot.x,
        y: target.y + spot.y,
      });
      continue;
    }
    strays.set(target.props.lessonId, [
      ...(strays.get(target.props.lessonId) ?? []),
      box,
    ]);
  }
  if (strays.size > 0)
    placeStrays(editor, lessonBoxesByLesson(editor), strays, newBoxes);
}

function placeStrays(
  editor: Editor,
  boxes: ReadonlyMap<string, LessonShape>,
  strays: ReadonlyMap<string, readonly LearningGoalShape[]>,
  newBoxes: ReadonlySet<TLShapeId>
) {
  const rect = (shapeId: TLShapeId) => {
    const r = rectOf(editor, shapeId);
    return r ? [r] : [];
  };
  const placed = spotsInsideLessons(
    {
      goals: goalBoxes(editor).flatMap((box) =>
        rect(box.id).map((r) => ({ goalId: box.props.goalId, rect: r }))
      ),
      lessons: [...boxes.values()].flatMap((box) =>
        rect(box.id).map((r) => ({ lessonId: box.props.lessonId, rect: r }))
      ),
    },
    new Map(
      [...strays].map(([lessonId, goals]) => [
        lessonId,
        goals.map((g) => g.props.goalId),
      ])
    ),
    new Set(
      [...boxes.values()]
        .filter((box) => newBoxes.has(box.id))
        .map((box) => box.props.lessonId)
    )
  );
  for (const [lessonId, goals] of strays) {
    const target = boxes.get(lessonId);
    if (!target) continue;
    const h = placed.lessonHeights.get(lessonId);
    if (h !== undefined)
      editor.updateShape({ id: target.id, type: target.type, props: { h } });
    for (const goal of goals) {
      const at = placed.goals.get(goal.props.goalId);
      if (at) editor.updateShape({ id: goal.id, type: goal.type, ...at });
    }
  }
}
