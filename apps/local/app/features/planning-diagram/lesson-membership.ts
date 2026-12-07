import { react, type Editor, type TLShape, type TLShapeId } from "tldraw";
import { lessonOnDrop } from "@/packages/planning-diagram/flags";
import type { PlanningStore } from "@/packages/planning-diagram/store";
import { goalBoxes, lessonBoxes } from "./canvas-facts";
import { isLearningGoalShape } from "./learning-goal-shape-type";
import { isLessonShape } from "./lesson-shape-type";
import { writeLessonChanges, type GoalLessonChange } from "./lesson-history";
import { isMidGesture } from "./planning-sync";

export interface LessonMembership {
  withoutDropping(run: () => void): void;
  restoreGoalLessons(
    changes: readonly { goalId: string; lessonId: string | null }[]
  ): void;
  dispose(): void;
}

const moved = (prev: TLShape, next: TLShape) =>
  prev.x !== next.x || prev.y !== next.y || prev.parentId !== next.parentId;

export function attachLessonMembership(
  editor: Editor,
  deps: { store: PlanningStore; replaying: () => boolean }
): LessonMembership {
  const { store } = deps;
  const dropped = new Set<TLShapeId>();
  const movedLessons = new Set<string>();
  let quiet = 0;
  let carrying = false;

  const carry = (lessonId: string, dx: number, dy: number) => {
    const selected = new Set(editor.getSelectedShapeIds());
    const members = goalBoxes(editor).filter(
      (box) =>
        !selected.has(box.id) &&
        store.getState().goals.find((g) => g.id === box.props.goalId)
          ?.lessonId === lessonId
    );
    if (members.length === 0) return;
    carrying = true;
    try {
      editor.updateShapes(
        members.map((box) => ({
          id: box.id,
          type: box.type,
          x: box.x + dx,
          y: box.y + dy,
        }))
      );
    } finally {
      carrying = false;
    }
  };

  const settle = () => {
    if (isMidGesture(editor)) return;
    const shapeIds = [...dropped];
    const carried = new Set(movedLessons);
    dropped.clear();
    movedLessons.clear();
    if (shapeIds.length === 0) return;
    const { lessons, goals } = store.getState();
    const live = new Set(lessons.map((l) => l.id));
    const boxes = lessonBoxes(editor).flatMap((box) => {
      const bounds = editor.getShapePageBounds(box);
      return live.has(box.props.lessonId) && bounds
        ? [{ lessonId: box.props.lessonId, box: bounds }]
        : [];
    });
    const changes = shapeIds.flatMap((shapeId): GoalLessonChange[] => {
      const shape = editor.getShape(shapeId);
      if (!isLearningGoalShape(shape)) return [];
      const goal = goals.find((g) => g.id === shape.props.goalId);
      if (!goal) return [];
      if (goal.lessonId !== null && carried.has(goal.lessonId)) return [];
      const center = editor.getShapePageBounds(shape)?.center;
      if (!center) return [];
      const lessonId = lessonOnDrop(center, boxes, goal.lessonId);
      if (lessonId === goal.lessonId) return [];
      if (!store.setGoalLesson(goal.id, lessonId).ok) return [];
      return [{ goalId: goal.id, before: goal.lessonId, after: lessonId }];
    });
    if (changes.length === 0) return;
    writeLessonChanges(editor, { goalLessons: changes, lessonPriorities: [] });
    recolour(changes.map((c) => c.goalId));
  };

  const recolour = (goalIds: readonly string[]) => {
    const ids = new Set(goalIds);
    const { goals } = store.getState();
    const updates = goalBoxes(editor)
      .filter((box) => ids.has(box.props.goalId))
      .map((box) => ({
        id: box.id,
        type: box.type,
        props: {
          sectionId:
            goals.find((g) => g.id === box.props.goalId)?.sectionId ?? "",
        },
      }));
    if (updates.length === 0) return;
    editor.run(() => editor.updateShapes(updates), { history: "ignore" });
  };

  const settleAfterTheGesture = () =>
    editor.timers.requestAnimationFrame(settle);

  const cleanups = [
    editor.sideEffects.registerAfterCreateHandler("shape", (shape) => {
      if (!isLearningGoalShape(shape) || quiet > 0 || deps.replaying()) return;
      dropped.add(shape.id);
    }),
    editor.sideEffects.registerAfterChangeHandler("shape", (prev, next) => {
      if (quiet > 0 || deps.replaying() || !moved(prev, next)) return;
      if (isLearningGoalShape(next)) {
        if (!carrying) dropped.add(next.id);
        return;
      }
      if (!isLessonShape(prev) || !isLessonShape(next)) return;
      movedLessons.add(next.props.lessonId);
      const resized =
        prev.props.w !== next.props.w || prev.props.h !== next.props.h;
      if (resized || prev.parentId !== next.parentId) return;
      carry(next.props.lessonId, next.x - prev.x, next.y - prev.y);
    }),
    editor.sideEffects.registerOperationCompleteHandler(settleAfterTheGesture),
    react("planning-diagram: settle Lessons after a gesture", () => {
      if (!isMidGesture(editor)) settleAfterTheGesture();
    }),
  ];

  return {
    withoutDropping(run) {
      quiet += 1;
      try {
        run();
      } finally {
        quiet -= 1;
      }
    },
    restoreGoalLessons(changes) {
      const restored = changes.filter(
        (c) => store.setGoalLesson(c.goalId, c.lessonId).ok
      );
      if (restored.length === 0) return;
      editor.timers.requestAnimationFrame(() =>
        recolour(restored.map((c) => c.goalId))
      );
    },
    dispose() {
      for (const cleanup of cleanups) cleanup();
    },
  };
}
