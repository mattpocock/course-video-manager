import { createShapeId, type Editor } from "tldraw";
import { lessonBoxShapeId } from "./box-placements";
import type {
  PlanningGoal,
  PlanningLesson,
} from "@/packages/planning-diagram/store";
import { lessonBoxes } from "./canvas-facts";
import { GOAL_BOX_HEIGHT, GOAL_BOX_WIDTH } from "./learning-goal-shape-type";
import {
  LESSON_BOX_HEIGHT,
  LESSON_BOX_WIDTH,
  LESSON_SHAPE_TYPE,
  isLessonShape,
} from "./lesson-shape-type";
import { lessonInterior, type Point } from "./planning-layout";

const LESSON_INTERIOR = {
  boxWidth: GOAL_BOX_WIDTH,
  boxHeight: GOAL_BOX_HEIGHT,
  gap: 28,
  padding: 24,
  header: 72,
  columns: 2,
  minSize: { w: LESSON_BOX_WIDTH, h: LESSON_BOX_HEIGHT },
};

export function relabelSavedLessons(
  editor: Editor,
  savedLessonId: (lessonId: string) => string
) {
  const updates = lessonBoxes(editor).flatMap((box) => {
    const saved = savedLessonId(box.props.lessonId);
    return saved === box.props.lessonId
      ? []
      : [{ id: box.id, type: box.type, props: { lessonId: saved } }];
  });
  if (updates.length === 0) return;
  editor.run(() => editor.updateShapes(updates), { history: "ignore" });
}

export function placeLessonWithGoals(
  editor: Editor,
  lesson: PlanningLesson,
  unplacedGoals: readonly PlanningGoal[],
  at: Point | undefined,
  canvas: {
    createGoalBox: (goal: PlanningGoal, at: Point) => void;
    drawArrowsOf: (goalIds: ReadonlySet<string>) => void;
    moveGoalBoxesQuietly: (positions: Map<string, Point>) => void;
    placedHeight: (goalId: string) => number | undefined;
    onceBoxesFit: (run: () => void) => void;
  }
) {
  if (lessonBoxes(editor).some((b) => b.props.lessonId === lesson.id)) return;
  const goals = unplacedGoals.filter((g) => g.lessonId === lesson.id);
  const goalIds = goals.map((g) => g.id);
  const centre = editor.getViewportPageBounds().center;
  const origin = at ?? {
    x: centre.x - LESSON_BOX_WIDTH / 2,
    y: centre.y - LESSON_BOX_HEIGHT / 2,
  };
  const first = lessonInterior(goalIds, origin, LESSON_INTERIOR);
  const shapeId = lessonBoxShapeId(lesson);
  const id = editor.getShape(shapeId) ? createShapeId() : shapeId;
  editor.markHistoryStoppingPoint("planning: place lesson");
  editor.run(() => {
    editor.createShape({
      id,
      type: LESSON_SHAPE_TYPE,
      x: origin.x,
      y: origin.y,
      props: {
        lessonId: lesson.id,
        seenTitle: lesson.title,
        sectionId: lesson.sectionId,
        ...first.size,
      },
    });
    for (const goal of goals) {
      const spot = first.positions.get(goal.id);
      if (spot) canvas.createGoalBox(goal, spot);
    }
    canvas.drawArrowsOf(new Set(goalIds));
    editor.select(id);
  });
  if (goals.length === 0) return;
  canvas.onceBoxesFit(() => {
    const fitted = lessonInterior(
      goalIds,
      origin,
      LESSON_INTERIOR,
      canvas.placedHeight
    );
    canvas.moveGoalBoxesQuietly(fitted.positions);
    const box = editor.getShape(id);
    if (!isLessonShape(box)) return;
    editor.run(
      () =>
        editor.updateShape({
          id,
          type: LESSON_SHAPE_TYPE,
          props: { h: Math.max(box.props.h, fitted.size.h) },
        }),
      { history: "ignore" }
    );
  });
}
