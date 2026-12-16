import { react, type Editor, type TLShape, type TLShapeId } from "tldraw";
import { lessonOnDrop } from "@/packages/planning-diagram/flags";
import type { PlanningStore } from "@/packages/planning-diagram/store";
import { goalBoxes, lessonBoxes } from "./canvas-facts";
import { containGoals, misplacedGoalBoxes } from "./goal-containment";
import { isLearningGoalShape } from "./learning-goal-shape-type";
import { isLessonShape, type LessonShape } from "./lesson-shape-type";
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

const resizedFromItsCorner = (prev: LessonShape, next: LessonShape) =>
  prev.parentId === next.parentId &&
  (prev.x !== next.x || prev.y !== next.y) &&
  (prev.props.w !== next.props.w || prev.props.h !== next.props.h);

export function attachLessonMembership(
  editor: Editor,
  deps: { store: PlanningStore; replaying: () => boolean }
): LessonMembership {
  const { store } = deps;
  const dropped = new Set<TLShapeId>();
  const released = new Set<TLShapeId>();
  let quiet = 0;

  const quietly = (run: () => void) => {
    quiet += 1;
    try {
      run();
    } finally {
      quiet -= 1;
    }
  };

  const contain = () => {
    if (isMidGesture(editor) || editor.isIn("select.resizing")) return;
    if (deps.replaying()) return;
    if (misplacedGoalBoxes(editor, store.getState()).length === 0) return;
    quietly(() =>
      editor.run(() => containGoals(editor, store.getState()), {
        history: "ignore",
      })
    );
  };

  const drop = (shapeIds: readonly TLShapeId[]) => {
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
      const center = editor.getShapePageBounds(shape)?.center;
      if (!center) return [];
      const lessonId = lessonOnDrop(center, boxes, goal.lessonId);
      if (lessonId === goal.lessonId) return [];
      if (!store.setGoalLesson(goal.id, lessonId).ok) return [];
      return [{ goalId: goal.id, before: goal.lessonId, after: lessonId }];
    });
    if (changes.length === 0) return;
    writeLessonChanges(editor, { goalLessons: changes, lessonPriorities: [] });
    const goalIds = changes.map((c) => c.goalId);
    quietly(() => containGoals(editor, store.getState(), new Set(goalIds)));
    recolour(goalIds);
  };

  const settle = () => {
    if (isMidGesture(editor)) return;
    const shapeIds = [...dropped];
    dropped.clear();
    if (shapeIds.length > 0) drop(shapeIds);
    contain();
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

  const keepGoalsStill = (prev: LessonShape, next: LessonShape) => {
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const children = editor
      .getSortedChildIdsForParent(next.id)
      .flatMap((id) => {
        const child = editor.getShape(id);
        return child ? [child] : [];
      });
    if (children.length === 0) return;
    quietly(() =>
      editor.updateShapes(
        children.map((child) => ({
          id: child.id,
          type: child.type,
          x: child.x - dx,
          y: child.y - dy,
        }))
      )
    );
  };

  const letGoOfGoals = (lessonBox: LessonShape) => {
    const selected = new Set(editor.getSelectedShapeIds());
    const goals = editor
      .getSortedChildIdsForParent(lessonBox.id)
      .filter((id) => !selected.has(id));
    if (goals.length === 0) return;
    for (const id of goals) released.add(id);
    quietly(() => editor.reparentShapes(goals, editor.getCurrentPageId()));
  };

  const settleAfterTheGesture = () =>
    editor.timers.requestAnimationFrame(settle);

  const cleanups = [
    editor.sideEffects.registerBeforeDeleteHandler("shape", (shape) => {
      if (released.has(shape.id)) return false;
      if (isLessonShape(shape)) letGoOfGoals(shape);
    }),
    editor.sideEffects.registerAfterCreateHandler("shape", (shape) => {
      if (!isLearningGoalShape(shape) || quiet > 0 || deps.replaying()) return;
      dropped.add(shape.id);
    }),
    editor.sideEffects.registerAfterChangeHandler("shape", (prev, next) => {
      if (quiet > 0 || deps.replaying() || !moved(prev, next)) return;
      if (isLearningGoalShape(next)) {
        dropped.add(next.id);
        return;
      }
      if (isLessonShape(prev) && isLessonShape(next)) {
        if (resizedFromItsCorner(prev, next)) keepGoalsStill(prev, next);
      }
    }),
    editor.sideEffects.registerOperationCompleteHandler(() => {
      released.clear();
      settleAfterTheGesture();
    }),
    store.subscribe(settleAfterTheGesture),
    react("planning-diagram: settle Lessons after a gesture", () => {
      if (!isMidGesture(editor)) settleAfterTheGesture();
    }),
  ];

  return {
    withoutDropping: quietly,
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
