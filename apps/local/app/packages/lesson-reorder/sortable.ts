import type {
  DragEndEvent,
  DragOverEvent,
  DragStartEvent,
} from "@dnd-kit/core";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useRef, useState, type CSSProperties } from "react";
import {
  resolveLessonDrop,
  resolveLessonMove,
  type LessonDrop,
  type LessonMove,
} from "./index";

const LESSON_DRAG_TYPE = "lesson";

/**
 * A Lesson row's sortable wiring: the node ref and transform for the row, and
 * the props to spread on its grip. A dragged row is dimmed, and so is each
 * other Lesson of a bulk drag (`isBulkDragPeer`).
 */
export function useSortableLesson(opts: {
  lessonId: string;
  sectionId: string;
  isBulkDragPeer?: boolean;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: opts.lessonId,
    data: { type: LESSON_DRAG_TYPE, sectionId: opts.sectionId },
  });

  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : opts.isBulkDragPeer ? 0.4 : undefined,
  };

  return { setNodeRef, style, gripProps: { ...attributes, ...listeners } };
}

/**
 * Drives Lesson dragging inside a DndContext. A drop resolves to a
 * surface-neutral `LessonMove` handed to `onMove`; a no-op drop gives none.
 * Drags of anything that is not a sortable Lesson are ignored, so a surface
 * can share the DndContext with its own drags (the course view's Sections).
 *
 * When a multi-Lesson selection exists, dragging a selected Lesson moves the
 * whole set; dragging an unselected Lesson clears the selection and drags
 * that Lesson alone. A resolved drop clears the selection too.
 *
 * `dropIndicator` powers the insertion line, `activeLesson` the overlay.
 */
export function useLessonReorderDrag<L extends { id: string }>(opts: {
  sections: readonly { id: string; lessons: readonly L[] }[];
  selectedLessonIds: ReadonlySet<string> | null;
  onMove: (move: LessonMove) => void;
  onClearSelection: () => void;
}) {
  const { sections, selectedLessonIds, onMove, onClearSelection } = opts;

  const [activeLessonId, setActiveLessonId] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<LessonDrop | null>(null);
  const [bulkDragIds, setBulkDragIds] = useState<ReadonlySet<string> | null>(
    null
  );

  const bulkDragIdsBeforeCommitRef = useRef<ReadonlySet<string> | null>(null);

  const isLessonDrag = (event: { active: DragStartEvent["active"] }) =>
    event.active.data.current?.type === LESSON_DRAG_TYPE;

  const reset = () => {
    bulkDragIdsBeforeCommitRef.current = null;
    setActiveLessonId(null);
    setDropIndicator(null);
    setBulkDragIds(null);
  };

  const onDragStart = (event: DragStartEvent) => {
    if (!isLessonDrag(event)) return;
    const draggedId = String(event.active.id);
    setActiveLessonId(draggedId);

    if (
      selectedLessonIds &&
      selectedLessonIds.has(draggedId) &&
      selectedLessonIds.size > 1
    ) {
      bulkDragIdsBeforeCommitRef.current = selectedLessonIds;
      setBulkDragIds(selectedLessonIds);
    } else {
      bulkDragIdsBeforeCommitRef.current = null;
      setBulkDragIds(null);
      if (selectedLessonIds) onClearSelection();
    }
  };

  const onDragOver = (event: DragOverEvent) => {
    if (!isLessonDrag(event)) return;
    setDropIndicator(resolveLessonDrop(event, sections));
  };

  const onDragEnd = (event: DragEndEvent) => {
    const bulkLessonIds = bulkDragIdsBeforeCommitRef.current;
    reset();
    if (!isLessonDrag(event)) return;

    const drop = resolveLessonDrop(event, sections);
    if (!drop) return;

    const move = resolveLessonMove({
      sections,
      lessonId: String(event.active.id),
      drop,
      bulkLessonIds,
    });
    if (move) onMove(move);

    onClearSelection();
  };

  const activeLesson = activeLessonId
    ? (sections
        .flatMap((s) => s.lessons)
        .find((l) => l.id === activeLessonId) ?? null)
    : null;

  return {
    dropIndicator,
    activeLesson,
    bulkDragIds,
    onDragStart,
    onDragOver,
    onDragEnd,
    onDragCancel: reset,
  };
}
