import { cn } from "@/lib/utils";
import type { CourseEditorEvent } from "@/services/course-editor-service";
import type { Lesson } from "./course-view-types";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";

export function buildLessonNavigateTo({
  compact,
  courseId,
  sectionId,
  lessonId,
}: {
  compact: boolean;
  courseId: string | undefined;
  sectionId: string;
  lessonId: string;
}): string | undefined {
  if (compact || !courseId) return undefined;
  return `/courses/${courseId}/sections/${sectionId}#${lessonId}`;
}

/**
 * The rename a lesson title edit commits, or null when there is nothing to
 * save: a blank value, or one that (after trimming) matches the title the
 * lesson already shows — its path when it has no title.
 */
export function buildLessonRenameEvent({
  value,
  lesson,
}: {
  value: string;
  lesson: Pick<Lesson, "id" | "title" | "path" | "rev">;
}): CourseEditorEvent | null {
  const newTitle = value.trim();
  if (newTitle && newTitle !== (lesson.title || lesson.path)) {
    return {
      type: "update-lesson-title",
      lessonId: lesson.id,
      expectedRev: lesson.rev,
      title: newTitle,
    };
  }
  return null;
}

export function useLessonTitleEditor({
  lesson,
  submitEvent,
}: {
  lesson: Lesson;
  submitEvent: (event: CourseEditorEvent) => void;
}) {
  const currentTitle = lesson.title || lesson.path;

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState("");

  const saveTitle = useCallback(
    (value: string) => {
      setEditingTitle(false);
      const event = buildLessonRenameEvent({ value, lesson });
      if (event) submitEvent(event);
    },
    [lesson, submitEvent]
  );

  const startEditingTitle = useCallback(() => {
    setTitleValue(currentTitle);
    setEditingTitle(true);
  }, [currentTitle]);

  return {
    editingTitle,
    titleValue,
    setTitleValue,
    setEditingTitle,
    saveTitle,
    startEditingTitle,
  };
}

export function LessonTitleEditor({
  lesson,
  isReadOnly,
  editingTitle,
  titleValue,
  onTitleValueChange,
  onCancel,
  onSave,
  onStartEditing,
  navigateTo,
}: {
  lesson: Lesson;
  isReadOnly: boolean;
  editingTitle: boolean;
  titleValue: string;
  onTitleValueChange: (v: string) => void;
  onCancel: () => void;
  onSave: (v: string) => void;
  onStartEditing: () => void;
  navigateTo?: string;
}) {
  const currentTitleDisplay = lesson.title || lesson.path;

  const handledRef = useRef(false);

  useEffect(() => {
    if (editingTitle) {
      handledRef.current = false;
    }
  }, [editingTitle]);

  if (!isReadOnly && editingTitle) {
    return (
      <div
        className="flex items-center gap-1 min-w-0"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          className="text-sm font-normal bg-transparent border-b border-foreground outline-none min-w-0"
          size={Math.max(titleValue.length, 1)}
          value={titleValue}
          autoFocus
          onChange={(e) => onTitleValueChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              handledRef.current = true;
              onCancel();
            }
            if (e.key === "Enter") {
              handledRef.current = true;
              onSave(titleValue);
            }
          }}
          onFocus={(e) => {
            handledRef.current = false;
            e.target.select();
          }}
          onBlur={() => {
            if (!handledRef.current) {
              onSave(titleValue);
            }
          }}
        />
      </div>
    );
  }

  if (navigateTo) {
    return (
      <Link
        to={navigateTo}
        className={cn(
          "text-sm font-normal hover:underline",
          "text-foreground/90"
        )}
        onClick={(e) => e.stopPropagation()}
      >
        {currentTitleDisplay}
      </Link>
    );
  }

  return (
    <span
      className={cn(
        "text-sm font-normal",
        "text-foreground/90",
        !isReadOnly && "cursor-pointer hover:underline"
      )}
      onClick={() => {
        if (!isReadOnly) onStartEditing();
      }}
    >
      {currentTitleDisplay}
    </span>
  );
}
