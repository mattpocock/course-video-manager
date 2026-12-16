import { createShapeId, type Editor, type TLShapeId } from "tldraw";
import type { LearningGoalDependency } from "@/packages/planning-diagram/store";
import { goalBoxes } from "./canvas-facts";

export function drawGoalArrow(
  editor: Editor,
  dependency: LearningGoalDependency
): TLShapeId | null {
  const boxes = goalBoxes(editor);
  const from = boxes.find((b) => b.props.goalId === dependency.prerequisiteId);
  const to = boxes.find((b) => b.props.goalId === dependency.dependentId);
  if (!from || !to) return null;
  const a = editor.getShapePageBounds(from)?.center;
  const b = editor.getShapePageBounds(to)?.center;
  if (!a || !b) return null;
  const id = createShapeId();
  editor.createShape({
    id,
    type: "arrow",
    x: a.x,
    y: a.y,
    props: { start: { x: 0, y: 0 }, end: { x: b.x - a.x, y: b.y - a.y } },
  });
  const binding = (toId: TLShapeId, terminal: "start" | "end") => ({
    type: "arrow" as const,
    fromId: id,
    toId,
    props: {
      terminal,
      normalizedAnchor: { x: 0.5, y: 0.5 },
      isExact: false,
      isPrecise: false,
      snap: "none" as const,
    },
  });
  editor.createBindings([binding(from.id, "start"), binding(to.id, "end")]);
  return id;
}
