import { useLessonReorderDrag } from "@/packages/lesson-reorder/sortable";
import type { CourseEditorEvent } from "@/services/course-editor-service";
import type { DragEndEvent } from "@dnd-kit/core";
import { lessonMoveToEditorEvent } from "./course-editor-helpers";
import type { courseViewReducer } from "./course-view-reducer";
import type { Section } from "./course-view-types";

/**
 * Drives lesson and section dragging within the course view's single
 * DndContext. Lesson drags go through the shared reorder module, whose moves
 * become course editor events: a within-section drop a `reorder-lessons`, a
 * cross-section drop a `move-lesson-to-section` (or `move-lessons-to-section`
 * for a multi-lesson selection) anchored at the drop position. Section drags
 * are delegated to `onSectionDragEnd`.
 */
export function useLessonDrag(opts: {
  sections: Section[];
  submitEvent: (event: CourseEditorEvent) => void;
  onSectionDragEnd: (event: DragEndEvent) => void;
  lessonSelection: courseViewReducer.LessonSelection;
  dispatch: (action: courseViewReducer.Action) => void;
}) {
  const { sections, submitEvent, onSectionDragEnd, lessonSelection, dispatch } =
    opts;

  const lessonDrag = useLessonReorderDrag({
    sections,
    selectedLessonIds: lessonSelection?.lessonIds ?? null,
    onMove: (move) => submitEvent(lessonMoveToEditorEvent(move)),
    onClearSelection: () => dispatch({ type: "clear-lesson-selection" }),
  });

  const onDragEnd = (event: DragEndEvent) => {
    lessonDrag.onDragEnd(event);
    if (event.active.data.current?.type === "section") {
      onSectionDragEnd(event);
    }
  };

  return { ...lessonDrag, onDragEnd };
}
