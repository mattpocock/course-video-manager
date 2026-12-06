import { getIndexBetween, type Editor, type TLShape } from "tldraw";
import { isLessonShape } from "./lesson-shape-type";

export function keepLessonBoxesBehind(editor: Editor): () => void {
  const siblings = (shape: TLShape) =>
    editor.getSortedChildIdsForParent(shape.parentId).flatMap((id) => {
      const sibling = editor.getShape(id);
      return sibling && sibling.id !== shape.id ? [sibling] : [];
    });

  const layered = <Shape extends TLShape>(shape: Shape): Shape => {
    const others = siblings(shape);
    if (isLessonShape(shape)) {
      const lowest = others.find((other) => !isLessonShape(other));
      if (!lowest || shape.index < lowest.index) return shape;
      const below = others.filter((other) => other.index < lowest.index).at(-1);
      return { ...shape, index: getIndexBetween(below?.index, lowest.index) };
    }
    const top = others.filter((other) => isLessonShape(other)).at(-1);
    if (!top || shape.index > top.index) return shape;
    const above = others.find((other) => other.index > top.index);
    return { ...shape, index: getIndexBetween(top.index, above?.index) };
  };

  const cleanups = [
    editor.sideEffects.registerBeforeCreateHandler("shape", layered),
    editor.sideEffects.registerBeforeChangeHandler("shape", (prev, next) =>
      prev.index === next.index && prev.parentId === next.parentId
        ? next
        : layered(next)
    ),
  ];
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}
