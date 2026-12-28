import type { HTMLAttributes, ReactNode } from "react";
import { GripVertical } from "lucide-react";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { EntityMenuContent } from "@/features/action-menu/action-menu";
import { STANDARD_ACTIONS } from "@/features/action-menu/standard-actions";
import type {
  PlanningGoal,
  PlanningLesson,
} from "@/packages/planning-diagram/store";
import { useSortableLesson } from "@/packages/lesson-reorder/sortable";
import { usePlanningCourseId } from "./planning-context";
import type { PlanningRuntime } from "./planning-runtime";
import { TrayGoals } from "./planning-tray-goals";

export const LESSON_DRAG_TYPE = "application/x-cvm-lesson";

export function TrayLesson({
  runtime,
  lesson,
  placed,
  goals,
}: {
  runtime: PlanningRuntime;
  lesson: PlanningLesson;
  placed: boolean;
  goals: readonly PlanningGoal[];
}) {
  const title = lesson.title || "Untitled Lesson";
  const { setNodeRef, style, gripProps } = useSortableLesson({
    lessonId: lesson.id,
    sectionId: lesson.sectionId,
  });
  const grip = <LessonGrip title={title} gripProps={gripProps} />;
  const heading = (
    <h4 className="min-w-0 flex-1 text-[13px] font-medium break-words text-zinc-100">
      {title}
    </h4>
  );
  return (
    <section
      ref={setNodeRef}
      style={style}
      aria-label={title}
      className="space-y-1.5"
    >
      <TrayLessonMenu runtime={runtime} lesson={lesson}>
        {placed ? (
          <div
            onClick={() => runtime.focusLesson(lesson.id)}
            className="group flex cursor-pointer items-start gap-1.5 px-1 pt-1"
          >
            {grip}
            {heading}
            <span className="shrink-0 rounded-full bg-zinc-700 px-2 py-0.5 text-[11px] font-medium text-zinc-100">
              Placed
            </span>
          </div>
        ) : (
          <div
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(LESSON_DRAG_TYPE, lesson.id);
              e.dataTransfer.effectAllowed = "copy";
            }}
            onClick={() => runtime.placeLesson(lesson.id)}
            className="group flex cursor-grab items-start gap-1.5 rounded-lg border-2 border-dashed border-zinc-700 bg-zinc-900/60 px-2 py-1.5 hover:border-zinc-500 active:cursor-grabbing"
          >
            {grip}
            {heading}
          </div>
        )}
      </TrayLessonMenu>
      {goals.length > 0 && (
        <div className="space-y-1.5 pl-3">
          <TrayGoals runtime={runtime} goals={goals} />
        </div>
      )}
    </section>
  );
}

function LessonGrip({
  title,
  gripProps,
}: {
  title: string;
  gripProps: HTMLAttributes<HTMLElement>;
}) {
  return (
    <span
      {...gripProps}
      aria-label={`Drag ${title}`}
      className="mt-0.5 shrink-0 cursor-grab touch-none text-zinc-600 group-hover:text-zinc-400 active:cursor-grabbing"
    >
      <GripVertical className="size-3.5" />
    </span>
  );
}

function TrayLessonMenu({
  runtime,
  lesson,
  children,
}: {
  runtime: PlanningRuntime;
  lesson: PlanningLesson;
  children: ReactNode;
}) {
  const courseId = usePlanningCourseId();
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <EntityMenuContent
        menu="context"
        entity={
          courseId
            ? {
                type: "lesson",
                id: runtime.store.savedLessonId(lesson.id),
                courseId,
                sectionId: lesson.sectionId,
              }
            : null
        }
        groups={{
          create: [
            {
              ...STANDARD_ACTIONS.add,
              label: "Add Video",
              onSelect: () => runtime.videos.requestAdd(lesson.id),
            },
          ],
        }}
      />
    </ContextMenu>
  );
}
