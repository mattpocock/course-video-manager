import { createShapeId, type Editor, type TLShapeId } from "tldraw";
import { lessonBoxShapeId } from "./box-layout";
import type {
  PlanningGoal,
  PlanningLesson,
  PlanningStore,
} from "@/packages/planning-diagram/store";
import { goalBoxes, lessonBoxes } from "./canvas-facts";
import { lessonBoxHolding } from "./goal-spots-in-lessons";
import { GOAL_BOX_HEIGHT, GOAL_BOX_WIDTH } from "./learning-goal-shape-type";
import {
  LESSON_BOX_HEIGHT,
  LESSON_BOX_WIDTH,
  LESSON_SHAPE_TYPE,
  lessonVideosHeight,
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
): TLShapeId[] {
  const updates = lessonBoxes(editor).flatMap((box) => {
    const saved = savedLessonId(box.props.lessonId);
    return saved === box.props.lessonId
      ? []
      : [{ id: box.id, type: box.type, props: { lessonId: saved } }];
  });
  if (updates.length === 0) return [];
  editor.run(() => editor.updateShapes(updates), { history: "ignore" });
  return updates.map((update) => update.id);
}

interface LessonCanvas {
  createGoalBox: (goal: PlanningGoal, at: Point) => void;
  drawArrowsOf: (goalIds: ReadonlySet<string>) => void;
  moveBoxesQuietly: (positions: Map<string, Point>) => void;
  placedHeight: (goalId: string) => number | undefined;
  onceBoxesFit: (run: () => void) => void;
  videoCount: (lessonId: string) => number;
}

export function boxSizesHolding(
  editor: Editor,
  goals: readonly PlanningGoal[],
  videoCount: (lessonId: string) => number
) {
  const boxes = goalBoxes(editor);
  return (lessonId: string) =>
    lessonBoxHolding(
      boxes
        .filter(
          (box) =>
            goals.find((g) => g.id === box.props.goalId)?.lessonId === lessonId
        )
        .map((box) => box.props),
      { w: LESSON_BOX_WIDTH, h: LESSON_BOX_HEIGHT },
      lessonVideosHeight(videoCount(lessonId))
    );
}

const NEW_LESSON_TITLE = "New lesson";

const DROPPED_LESSON_GRAB_OFFSET_Y = 24;

export function createLessonPlacing(
  editor: Editor,
  deps: LessonCanvas & {
    store: PlanningStore;
    lesson: (lessonId: string) => PlanningLesson | undefined;
    unplacedGoals: () => readonly PlanningGoal[];
  }
) {
  const placeLesson = (lessonId: string, at?: Point) => {
    const target = deps.lesson(lessonId);
    if (!target) return undefined;
    return placeLessonWithGoals(editor, target, deps.unplacedGoals(), at, deps);
  };
  return {
    placeLesson,
    focusLesson(lessonId: string) {
      const box = lessonBoxes(editor).find(
        (b) => b.props.lessonId === lessonId
      );
      if (!box) return;
      editor.select(box.id);
      editor.zoomToSelection({ animation: { duration: 300 } });
    },
    dropLessonOnCanvas(lessonId: string, client: Point) {
      if (editor.getInstanceState().isReadonly) return undefined;
      const point = editor.screenToPage(client);
      return placeLesson(lessonId, {
        x: point.x - LESSON_BOX_WIDTH / 2,
        y: point.y - DROPPED_LESSON_GRAB_OFFSET_Y,
      });
    },
    addLessonAt(sectionId: string, at: Point) {
      const added = deps.store.addLesson({
        sectionId,
        title: NEW_LESSON_TITLE,
      });
      if (!added.ok) return undefined;
      const id = placeLesson(added.lesson.id, at);
      if (id) editor.setEditingShape(id);
      return id;
    },
  };
}

function placeLessonWithGoals(
  editor: Editor,
  lesson: PlanningLesson,
  unplacedGoals: readonly PlanningGoal[],
  at: Point | undefined,
  canvas: LessonCanvas
): TLShapeId | undefined {
  if (lessonBoxes(editor).some((b) => b.props.lessonId === lesson.id))
    return undefined;
  const goals = unplacedGoals.filter((g) => g.lessonId === lesson.id);
  const goalIds = goals.map((g) => g.id);
  const centre = editor.getViewportPageBounds().center;
  const origin = at ?? {
    x: centre.x - LESSON_BOX_WIDTH / 2,
    y: centre.y - LESSON_BOX_HEIGHT / 2,
  };
  const first = lessonInterior(goalIds, origin, LESSON_INTERIOR);
  const goalsOnly = lessonInterior(goalIds, origin, {
    ...LESSON_INTERIOR,
    minSize: { w: 0, h: 0 },
  });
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
        w: first.size.w,
        h: Math.max(
          first.size.h,
          Math.max(LESSON_INTERIOR.header, goalsOnly.size.h) +
            lessonVideosHeight(canvas.videoCount(lesson.id))
        ),
      },
    });
    for (const goal of goals) {
      const spot = first.positions.get(goal.id);
      if (spot) canvas.createGoalBox(goal, spot);
    }
    canvas.drawArrowsOf(new Set(goalIds));
    editor.select(id);
  });
  if (goals.length === 0) return id;
  canvas.onceBoxesFit(() => {
    const fitted = lessonInterior(
      goalIds,
      origin,
      LESSON_INTERIOR,
      canvas.placedHeight
    );
    canvas.moveBoxesQuietly(fitted.positions);
  });
  return id;
}
