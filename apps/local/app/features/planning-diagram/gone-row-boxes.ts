import type { Editor } from "tldraw";
import type { PlanningState } from "@/packages/planning-diagram/store";
import { isLearningGoalShape } from "./learning-goal-shape-type";
import { isLessonShape } from "./lesson-shape-type";

export function takeOffBoxesOfGoneRows(
  editor: Editor,
  { goals, lessons }: Pick<PlanningState, "goals" | "lessons">,
  quietly: (run: () => void) => void
) {
  const goalIds = new Set(goals.map((g) => g.id));
  const lessonIds = new Set(lessons.map((l) => l.id));
  const gone = editor
    .getCurrentPageShapes()
    .filter(
      (shape) =>
        (isLearningGoalShape(shape) && !goalIds.has(shape.props.goalId)) ||
        (isLessonShape(shape) && !lessonIds.has(shape.props.lessonId))
    );
  if (gone.length === 0) return;
  const pageId = editor.getCurrentPageId();
  const goneIds = new Set(gone.map((shape) => shape.id));
  const released = gone
    .filter(isLessonShape)
    .flatMap((box) => editor.getSortedChildIdsForParent(box.id))
    .filter((id) => !goneIds.has(id));
  quietly(() =>
    editor.run(
      () => {
        if (released.length > 0) editor.reparentShapes(released, pageId);
        editor.deleteShapes([...goneIds]);
      },
      { history: "ignore" }
    )
  );
}
