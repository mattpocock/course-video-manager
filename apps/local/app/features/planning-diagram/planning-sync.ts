import { react, type Editor, type TLShapeId } from "tldraw";
import type {
  LearningGoalDependency,
  PlanningStore,
} from "@/packages/planning-diagram/store";
import { deriveArrows } from "@/packages/planning-diagram/arrows";
import {
  arrowDependency,
  arrowSelfGoal,
  goalBoxes,
  lessonBoxes,
  readCanvasFacts,
} from "./canvas-facts";
import { drawGoalArrow } from "./goal-arrow";
import { isLearningGoalShape } from "./learning-goal-shape-type";
import { isLessonShape, type LessonShape } from "./lesson-shape-type";
import { trayDeletionReplay } from "./tray-deletions";

const MID_GESTURE_PATHS = [
  "select.dragging_handle",
  "select.pointing_handle",
  "select.translating",
  "arrow.pointing",
];

export const isMidGesture = (editor: Editor) =>
  MID_GESTURE_PATHS.some((path) => editor.isIn(path));

const sameDependency = (
  a: LearningGoalDependency | null,
  b: LearningGoalDependency | null
) =>
  a?.prerequisiteId === b?.prerequisiteId && a?.dependentId === b?.dependentId;

export interface PlanningSync {
  confirmGoalDeletion(goalIds: readonly string[]): void;
  unplace(run: () => void): void;
  adoptNewGoal(goalId: string): void;
  replay(run: () => void): void;
  dispose(): void;
}

export function attachPlanningSync(
  editor: Editor,
  deps: {
    store: PlanningStore;
    onCycleRefused: (loop: readonly string[]) => void;
    onEraseGoals: (shapeIds: TLShapeId[]) => void;
  }
): PlanningSync {
  const { store } = deps;
  const committed = new Map<TLShapeId, LearningGoalDependency>();
  for (const shape of editor.getCurrentPageShapes()) {
    if (shape.type !== "arrow") continue;
    const dependency = arrowDependency(editor, shape.id);
    if (dependency) committed.set(shape.id, dependency);
  }
  const dirtyArrows = new Set<TLShapeId>();
  const replayedArrows = new Set<TLShapeId>();
  let latestDrawnArrow: TLShapeId | null = null;
  let drawing = false;
  const markDirty = (arrowId: TLShapeId) => {
    if (drawing) return;
    dirtyArrows.add(arrowId);
    if (replaying) replayedArrows.add(arrowId);
  };
  const removedByCanvas = new Set<string>();
  const addedByCanvas = new Set<string>();
  const stored = (d: LearningGoalDependency) =>
    store.getState().dependencies.some((other) => sameDependency(other, d));
  const key = (d: LearningGoalDependency) =>
    `${d.prerequisiteId}→${d.dependentId}`;
  const confirmed = new Set<string>();
  const createdByCanvas = new Set<string>();
  const deletedByCanvas = new Set<string>();
  let replaying = false;
  let unplacing = false;
  const unboundFromBox = new Map<TLShapeId, TLShapeId[]>();
  const forgetCanvasHistory = (goalId: string) => {
    createdByCanvas.delete(goalId);
    deletedByCanvas.delete(goalId);
  };
  const goalLive = (goalId: string) =>
    store.getState().goals.some((goal) => goal.id === goalId);
  const placed = (goalId: string) =>
    goalBoxes(editor).some((box) => box.props.goalId === goalId);
  const leftWithUnplacedGoal = (d: LearningGoalDependency) =>
    [d.prerequisiteId, d.dependentId].some(
      (goalId) => !placed(goalId) && goalLive(goalId)
    );

  let disposed = false;
  const flushArrows = () => {
    if (disposed || isMidGesture(editor)) return;
    if (dirtyArrows.size > 0) {
      const arrowIds = [...dirtyArrows];
      dirtyArrows.clear();
      for (const arrowId of arrowIds) syncArrow(arrowId);
      replayedArrows.clear();
    }
    drawDependencies();
  };

  const drawDependencies = () => {
    if (replaying || isMidGesture(editor) || dirtyArrows.size > 0) return;
    const plan = deriveArrows(readCanvasFacts(editor), store.getState());
    if (plan.missing.length === 0 && plan.stale.length === 0) return;
    drawing = true;
    try {
      editor.run(
        () => {
          for (const arrowId of plan.stale) committed.delete(arrowId);
          editor.deleteShapes(plan.stale);
          for (const dependency of plan.missing) {
            const arrowId = drawGoalArrow(editor, dependency);
            if (arrowId) committed.set(arrowId, dependency);
          }
        },
        { history: "ignore" }
      );
    } finally {
      drawing = false;
    }
  };

  const flushArrowsOutsideToolHandOff = () =>
    editor.timers.requestAnimationFrame(flushArrows);

  const drawnElsewhere = (
    arrowId: TLShapeId,
    dependency: LearningGoalDependency
  ) =>
    [...committed].some(
      ([otherId, other]) =>
        otherId !== arrowId && sameDependency(other, dependency)
    );

  const syncArrow = (arrowId: TLShapeId) => {
    if (refusedSelfArrow(arrowId) && !committed.has(arrowId)) return;
    syncArrowDependency(arrowId);
  };

  const syncArrowDependency = (arrowId: TLShapeId) => {
    const current = arrowDependency(editor, arrowId);
    const previous = committed.get(arrowId) ?? null;
    if (sameDependency(current, previous)) return;
    committed.delete(arrowId);
    const undoesOwnWrite = (written: Set<string>, d: LearningGoalDependency) =>
      !replayedArrows.has(arrowId) || written.has(key(d));
    if (
      previous &&
      !drawnElsewhere(arrowId, previous) &&
      !leftWithUnplacedGoal(previous) &&
      undoesOwnWrite(addedByCanvas, previous)
    ) {
      const goneWithGoal =
        deletedByCanvas.has(previous.prerequisiteId) ||
        deletedByCanvas.has(previous.dependentId);
      if (stored(previous) || goneWithGoal) removedByCanvas.add(key(previous));
      store.removeDependency(previous);
    }
    if (!current) return;
    if (!undoesOwnWrite(removedByCanvas, current)) {
      if (stored(current)) committed.set(arrowId, current);
      return;
    }
    linkArrow(arrowId, current);
  };

  const linkArrow = (arrowId: TLShapeId, current: LearningGoalDependency) => {
    const existed = stored(current);
    const result = store.addDependency(current);
    if (result.ok) {
      if (latestDrawnArrow === arrowId) latestDrawnArrow = null;
      if (!existed) addedByCanvas.add(key(current));
      committed.set(arrowId, current);
      return;
    }
    if (result.reason !== "cycle") return;
    refuseArrow(arrowId);
    deps.onCycleRefused(result.loop);
  };

  const refusedSelfArrow = (arrowId: TLShapeId) => {
    if (arrowDependency(editor, arrowId)) return false;
    const self = arrowSelfGoal(editor, arrowId);
    if (self === null) return false;
    refuseArrow(arrowId);
    deps.onCycleRefused([self, self]);
    return true;
  };

  const refuseArrow = (arrowId: TLShapeId) => {
    const drawnLast = latestDrawnArrow === arrowId;
    latestDrawnArrow = null;
    if (drawnLast && !replayedArrows.has(arrowId)) editor.bail();
    if (!editor.getShape(arrowId)) return;
    editor.run(() => editor.deleteShapes([arrowId]), { history: "ignore" });
  };

  const withNewLessonIfCopied = (shape: LessonShape): LessonShape => {
    const taken = lessonBoxes(editor).some(
      (box) => box.props.lessonId === shape.props.lessonId
    );
    if (!taken) return shape;
    const original = store
      .getState()
      .lessons.find((l) => l.id === shape.props.lessonId);
    if (!original) return shape;
    const added = store.addLesson({
      sectionId: original.sectionId,
      title: original.title,
    });
    if (!added.ok) return shape;
    return {
      ...shape,
      props: {
        ...shape.props,
        lessonId: added.lesson.id,
        seenTitle: added.lesson.title,
        sectionId: added.lesson.sectionId,
      },
    };
  };

  const cleanups = [
    store.subscribe(flushArrowsOutsideToolHandOff),
    editor.sideEffects.registerBeforeCreateHandler("shape", (shape) => {
      if (replaying) return shape;
      if (isLessonShape(shape)) return withNewLessonIfCopied(shape);
      if (!isLearningGoalShape(shape)) return shape;
      const taken = goalBoxes(editor).some(
        (box) => box.props.goalId === shape.props.goalId
      );
      if (!taken) return shape;
      const original = store
        .getState()
        .goals.find((g) => g.id === shape.props.goalId);
      const added = store.addGoal({
        title: shape.props.seenTitle,
        priority: original?.priority ?? shape.props.priority,
      });
      createdByCanvas.add(added.goal.id);
      return {
        ...shape,
        props: {
          ...shape.props,
          goalId: added.goal.id,
          sectionId: "",
        },
      };
    }),
    editor.sideEffects.registerAfterCreateHandler("shape", (shape) => {
      if (shape.type === "arrow") {
        if (drawing) return;
        markDirty(shape.id);
        latestDrawnArrow = !replaying && editor.isIn("arrow") ? shape.id : null;
        return;
      }
      if (!isLearningGoalShape(shape)) return;
      const { goalId } = shape.props;
      if (replaying && deletedByCanvas.has(goalId) && !goalLive(goalId)) {
        store.restoreGoal({
          id: shape.props.goalId,
          lessonId: null,
          sectionId: shape.props.sectionId || null,
          title: shape.props.seenTitle,
          priority: shape.props.priority,
        });
      }
    }),
    editor.sideEffects.registerBeforeDeleteHandler("shape", (shape) => {
      if (!isLearningGoalShape(shape)) return;
      const asks =
        editor.isIn("eraser") &&
        !unplacing &&
        goalLive(shape.props.goalId) &&
        !confirmed.has(shape.props.goalId);
      if (asks) {
        deps.onEraseGoals([shape.id]);
        return false;
      }
    }),
    editor.sideEffects.registerBeforeDeleteHandler("binding", (binding) => {
      if (binding.type !== "arrow" || replaying) return;
      const arrows = unboundFromBox.get(binding.toId) ?? [];
      unboundFromBox.set(binding.toId, [...arrows, binding.fromId]);
    }),
    editor.sideEffects.registerAfterDeleteHandler("shape", (shape) => {
      if (shape.type === "arrow") {
        markDirty(shape.id);
        return;
      }
      if (!isLearningGoalShape(shape)) return;
      const arrowIds = (unboundFromBox.get(shape.id) ?? []).filter((arrowId) =>
        editor.getShape(arrowId)
      );
      unboundFromBox.delete(shape.id);
      if (arrowIds.length > 0) editor.deleteShapes(arrowIds);
      const { goalId } = shape.props;
      const deletes =
        confirmed.has(goalId) ||
        (replaying &&
          (createdByCanvas.has(goalId) || deletedByCanvas.has(goalId)));
      confirmed.delete(goalId);
      if (!deletes) {
        if (!replaying) forgetCanvasHistory(goalId);
        return;
      }
      if (!goalLive(goalId)) return;
      store.deleteGoal(goalId);
      deletedByCanvas.add(goalId);
    }),
    editor.sideEffects.registerAfterChangeHandler("shape", (prev, next) => {
      if (!isLearningGoalShape(prev) || !isLearningGoalShape(next)) return;
      const goal = store
        .getState()
        .goals.find((g) => g.id === next.props.goalId);
      if (!goal) return;
      const { seenTitle, priority } = next.props;
      if (prev.props.seenTitle !== seenTitle && goal.title !== seenTitle)
        store.renameGoal(goal.id, seenTitle);
      if (prev.props.priority !== priority && goal.priority !== priority)
        store.setGoalPriority(goal.id, priority);
    }),
    editor.sideEffects.registerAfterChangeHandler("document", (prev, next) => {
      if (!replaying) return;
      const replay = trayDeletionReplay(prev, next);
      if (!replay) return;
      if ("restore" in replay) {
        for (const goal of replay.restore) {
          const restored = store.restoreGoal(goal);
          if (!restored.ok) continue;
          for (const loop of restored.refusedLoops) deps.onCycleRefused(loop);
        }
        return;
      }
      for (const goal of replay.delete) {
        if (goalLive(goal.id) && !placed(goal.id)) store.deleteGoal(goal.id);
      }
    }),
    editor.sideEffects.registerAfterCreateHandler("binding", (binding) => {
      if (binding.type === "arrow") markDirty(binding.fromId);
    }),
    editor.sideEffects.registerAfterChangeHandler("binding", (_prev, next) => {
      if (next.type === "arrow") markDirty(next.fromId);
    }),
    editor.sideEffects.registerAfterDeleteHandler("binding", (binding) => {
      if (binding.type === "arrow") markDirty(binding.fromId);
    }),
    editor.sideEffects.registerOperationCompleteHandler(() => {
      unboundFromBox.clear();
      flushArrowsOutsideToolHandOff();
    }),
    react("planning-diagram: flush arrows after a gesture", () => {
      if (!isMidGesture(editor))
        editor.timers.requestAnimationFrame(flushArrows);
    }),
  ];

  drawDependencies();

  return {
    confirmGoalDeletion(goalIds) {
      for (const goalId of goalIds) confirmed.add(goalId);
    },
    unplace(run) {
      unplacing = true;
      try {
        run();
      } finally {
        unplacing = false;
      }
    },
    adoptNewGoal(goalId) {
      createdByCanvas.add(goalId);
    },
    replay(run) {
      replaying = true;
      try {
        run();
      } finally {
        replaying = false;
      }
    },
    dispose() {
      disposed = true;
      for (const cleanup of cleanups) cleanup();
    },
  };
}
