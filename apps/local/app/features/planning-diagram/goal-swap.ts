import type { Box, Editor, TLDocument, TLShapeId } from "tldraw";
import { STRAIGHT_ARROW } from "@cvm/core/lib/diagram-layout";
import type {
  ArrowLook,
  DiagramLayoutStore,
  GoalArrowEnds,
} from "@/packages/planning-diagram/diagram-layout-store";
import type {
  PlanningGoal,
  PlanningStore,
} from "@/packages/planning-diagram/store";
import { lineageOf } from "./box-layout";
import type { ArrowBends } from "./goal-arrow-bends";
import {
  isLearningGoalShape,
  type LearningGoalShape,
} from "./learning-goal-shape-type";

const META_KEY = "goalSwap";

function swapPair(
  editor: Editor,
  store: PlanningStore,
  shapeIds: readonly TLShapeId[]
): [LearningGoalShape, LearningGoalShape] | null {
  if (shapeIds.length !== 2) return null;
  const { goals } = store.getState();
  const boxes = shapeIds.flatMap((shapeId) => {
    const shape = editor.getShape(shapeId);
    if (!isLearningGoalShape(shape)) return [];
    return goals.some((g) => g.id === shape.props.goalId) ? [shape] : [];
  });
  const [one, other] = boxes;
  if (!one || !other || one.props.goalId === other.props.goalId) return null;
  return [one, other];
}

function swappedBends(
  goals: readonly PlanningGoal[],
  diagramLayout: Pick<DiagramLayoutStore, "bend">,
  one: PlanningGoal,
  other: PlanningGoal
): { ends: GoalArrowEnds; look: ArrowLook }[] {
  const end = (goal: PlanningGoal) => ({
    lineageId: lineageOf(goal),
    id: goal.id,
  });
  const swapped = (goal: PlanningGoal) =>
    goal.id === one.id ? other : goal.id === other.id ? one : goal;
  const touched = [one, other];
  const pairs = goals.flatMap((goal) =>
    touched.flatMap((swapping): (readonly [PlanningGoal, PlanningGoal])[] =>
      goal.id === swapping.id
        ? []
        : [
            [goal, swapping],
            [swapping, goal],
          ]
    )
  );
  const unique = new Map<string, readonly [PlanningGoal, PlanningGoal]>(
    pairs.map((pair) => [`${pair[0].id}\u0000${pair[1].id}`, pair])
  );
  return [...unique.values()].flatMap(([prerequisite, dependent]) => {
    const from = diagramLayout.bend(
      lineageOf(swapped(prerequisite)),
      lineageOf(swapped(dependent))
    );
    const now = diagramLayout.bend(
      lineageOf(prerequisite),
      lineageOf(dependent)
    );
    if (from === undefined && now === undefined) return [];
    return [
      {
        ends: { prerequisite: end(prerequisite), dependent: end(dependent) },
        look: from ?? STRAIGHT_ARROW,
      },
    ];
  });
}

interface StoredSwap {
  step: number;
  goalIds: readonly [string, string] | null;
}

const readSwap = (document: TLDocument): StoredSwap => {
  const stored: unknown = document.meta[META_KEY];
  if (typeof stored !== "object" || stored === null) {
    return { step: 0, goalIds: null };
  }
  const step = "step" in stored ? stored.step : 0;
  const goalIds = "goalIds" in stored ? stored.goalIds : null;
  const ids: unknown[] = Array.isArray(goalIds) ? goalIds : [];
  const [one, other] = ids;
  return {
    step: typeof step === "number" ? step : 0,
    goalIds:
      typeof one === "string" && typeof other === "string"
        ? [one, other]
        : null,
  };
};

function writeGoalSwap(editor: Editor, goalIds: [string, string]) {
  const document = editor.getDocumentSettings();
  const { step } = readSwap(document);
  editor.store.put([
    {
      ...document,
      meta: { ...document.meta, [META_KEY]: { step: step + 1, goalIds } },
    },
  ]);
}

function replayGoalSwaps(
  editor: Editor,
  deps: {
    replaying: () => boolean;
    swap: (goalIds: readonly [string, string]) => void;
  }
): () => void {
  return editor.sideEffects.registerAfterChangeHandler(
    "document",
    (prev, next) => {
      if (!deps.replaying()) return;
      const before = readSwap(prev);
      const after = readSwap(next);
      if (before.step === after.step) return;
      const goalIds = after.step < before.step ? before.goalIds : after.goalIds;
      if (goalIds) deps.swap(goalIds);
    }
  );
}

export interface GoalSwap {
  pairOf(
    shapeIds: readonly TLShapeId[]
  ): [LearningGoalShape, LearningGoalShape] | null;
  swap(shapeIds: readonly TLShapeId[]): void;
  dispose(): void;
}

export function attachGoalSwap(
  editor: Editor,
  deps: {
    store: PlanningStore;
    diagramLayout: DiagramLayoutStore;
    arrowBends: Pick<ArrowBends, "adoptSaved">;
    replaying: () => boolean;
    quietly: (run: () => void) => void;
  }
): GoalSwap {
  const { store, diagramLayout } = deps;
  const goal = (goalId: string) =>
    store.getState().goals.find((g) => g.id === goalId);

  const swapInStore = (goalIds: readonly [string, string]) => {
    const [one, other] = goalIds.map(goal);
    if (!one || !other) return false;
    const bends = swappedBends(
      store.getState().goals,
      diagramLayout,
      one,
      other
    );
    if (!store.swapGoals(one.id, other.id).ok) return false;
    for (const { ends, look } of bends) diagramLayout.setBend(ends, look);
    deps.arrowBends.adoptSaved();
    return true;
  };

  const centredOn = (box: LearningGoalShape, own: Box, at: Box) => {
    const point = editor.getPointInParentSpace(box, {
      x: at.center.x - own.w / 2,
      y: at.center.y - own.h / 2,
    });
    return { id: box.id, type: box.type, x: point.x, y: point.y };
  };

  const stopReplaying = replayGoalSwaps(editor, {
    replaying: deps.replaying,
    swap: (goalIds) => void swapInStore(goalIds),
  });

  return {
    pairOf: (shapeIds) => swapPair(editor, store, shapeIds),
    swap(shapeIds) {
      const pair = swapPair(editor, store, shapeIds);
      if (!pair) return;
      const [one, other] = pair;
      const oneBounds = editor.getShapePageBounds(one);
      const otherBounds = editor.getShapePageBounds(other);
      if (!oneBounds || !otherBounds) return;
      const goalIds: [string, string] = [one.props.goalId, other.props.goalId];
      editor.markHistoryStoppingPoint("planning: swap goals");
      if (!swapInStore(goalIds)) return;
      deps.quietly(() =>
        editor.run(() => {
          writeGoalSwap(editor, goalIds);
          editor.updateShapes([
            centredOn(one, oneBounds, otherBounds),
            centredOn(other, otherBounds, oneBounds),
          ]);
        })
      );
    },
    dispose: stopReplaying,
  };
}
