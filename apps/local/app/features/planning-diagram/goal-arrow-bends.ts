import type { Editor, TLArrowShape, TLShape, TLShapeId } from "tldraw";
import { STRAIGHT_ARROW } from "@cvm/core/lib/diagram-layout";
import type {
  ArrowLook,
  GoalArrowEnds,
  DiagramLayoutStore,
} from "@/packages/planning-diagram/diagram-layout-store";
import type { PlanningState } from "@/packages/planning-diagram/store";
import { readCanvasFacts } from "./canvas-facts";
import { isMidGesture } from "./planning-sync";

export interface ArrowBends {
  adoptSaved(): void;
  dispose(): void;
}

const isArrow = (shape: TLShape | undefined): shape is TLArrowShape =>
  shape?.type === "arrow";

const lookOf = (arrow: TLArrowShape): ArrowLook => ({
  kind: arrow.props.kind,
  bend: arrow.props.bend,
  elbowMidPoint: arrow.props.elbowMidPoint,
});

const sameLook = (a: ArrowLook, b: ArrowLook) =>
  a.kind === b.kind && a.bend === b.bend && a.elbowMidPoint === b.elbowMidPoint;

interface Seen {
  pair: string;
  look: ArrowLook;
}

export function attachArrowBends(
  editor: Editor,
  deps: { state: () => PlanningState; diagramLayout: DiagramLayoutStore }
): ArrowBends {
  const seen = new Map<TLShapeId, Seen>();
  let applying = false;

  const goalArrows = () => {
    const lineageOf = new Map(
      deps.state().goals.map((goal) => [goal.id, goal.lineageId ?? goal.id])
    );
    return readCanvasFacts(editor).arrows.flatMap((facts) => {
      const arrow = editor.getShape(facts.arrowId);
      const prerequisite = lineageOf.get(facts.prerequisiteId);
      const dependent = lineageOf.get(facts.dependentId);
      if (!isArrow(arrow) || !prerequisite || !dependent) return [];
      const ends: GoalArrowEnds = {
        prerequisite: { lineageId: prerequisite, id: facts.prerequisiteId },
        dependent: { lineageId: dependent, id: facts.dependentId },
      };
      return [
        {
          arrow,
          ends,
          pair: `${prerequisite}\u0000${dependent}`,
        },
      ];
    });
  };

  const keptLook = (ends: GoalArrowEnds) =>
    deps.diagramLayout.bend(
      ends.prerequisite.lineageId,
      ends.dependent.lineageId
    );

  const bend = (arrow: TLArrowShape, look: ArrowLook) => {
    applying = true;
    try {
      editor.run(
        () =>
          editor.updateShape({
            id: arrow.id,
            type: "arrow",
            props: { ...look },
          }),
        { history: "ignore" }
      );
    } finally {
      applying = false;
    }
  };

  const settle = () => {
    if (applying || isMidGesture(editor)) return;
    const drawn = goalArrows();
    const live = new Set(drawn.map(({ arrow }) => arrow.id));
    for (const id of seen.keys()) if (!live.has(id)) seen.delete(id);
    for (const { arrow, ends, pair } of drawn) {
      const look = lookOf(arrow);
      const before = seen.get(arrow.id);
      if (before?.pair !== pair) {
        const kept = keptLook(ends);
        if (kept && !sameLook(kept, look)) bend(arrow, kept);
        seen.set(arrow.id, { pair, look: kept ?? look });
        continue;
      }
      if (sameLook(before.look, look)) continue;
      seen.set(arrow.id, { pair, look });
      deps.diagramLayout.setBend(ends, look);
    }
  };

  const stop = editor.sideEffects.registerOperationCompleteHandler(settle);
  settle();

  return {
    adoptSaved() {
      for (const { arrow, ends, pair } of goalArrows()) {
        const kept = keptLook(ends) ?? STRAIGHT_ARROW;
        if (!sameLook(kept, lookOf(arrow))) bend(arrow, kept);
        seen.set(arrow.id, { pair, look: kept });
      }
    },
    dispose: stop,
  };
}
