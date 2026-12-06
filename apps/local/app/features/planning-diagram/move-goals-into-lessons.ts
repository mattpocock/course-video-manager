import type { Editor, TLShapeId } from "tldraw";
import type { AmbiguityFlag } from "@/packages/planning-diagram/flags";
import { goalBoxes, lessonBoxes } from "./canvas-facts";
import { spotsInsideLessons } from "./goal-spots-in-lessons";
import type { Rect } from "./planning-layout";

const rectOf = (editor: Editor, shapeId: TLShapeId): Rect[] => {
  const bounds = editor.getShapePageBounds(shapeId);
  return bounds ? [{ x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h }] : [];
};

export function moveGoalsIntoLessons(
  editor: Editor,
  flags: readonly AmbiguityFlag[]
) {
  const strays = new Map<string, string[]>();
  for (const flag of flags) {
    if (flag.kind !== "goal-outside-own-lesson") continue;
    strays.set(flag.lessonId, [
      ...(strays.get(flag.lessonId) ?? []),
      flag.goalId,
    ]);
  }
  if (strays.size === 0) return;
  const placed = spotsInsideLessons(
    {
      goals: goalBoxes(editor).flatMap((box) =>
        rectOf(editor, box.id).map((rect) => ({
          goalId: box.props.goalId,
          rect,
        }))
      ),
      lessons: lessonBoxes(editor).flatMap((box) =>
        rectOf(editor, box.id).map((rect) => ({
          lessonId: box.props.lessonId,
          rect,
        }))
      ),
    },
    strays
  );
  editor.markHistoryStoppingPoint("planning: move goals into lessons");
  editor.run(() => {
    editor.updateShapes(
      goalBoxes(editor).flatMap((box) => {
        const at = placed.goals.get(box.props.goalId);
        return at ? [{ id: box.id, type: box.type, ...at }] : [];
      })
    );
    editor.updateShapes(
      lessonBoxes(editor).flatMap((box) => {
        const h = placed.lessonHeights.get(box.props.lessonId);
        return h === undefined
          ? []
          : [{ id: box.id, type: box.type, props: { h } }];
      })
    );
  });
}
