import { cn } from "@/lib/utils";
import { courseViewReducer } from "@/features/course-view/course-view-reducer";
import type { CourseEditorEvent } from "@/services/course-editor-service";
import { SectionCard } from "./section-card";
import { type LoaderData } from "./course-view-types";

import {
  DndContext,
  DragOverlay,
  closestCenter,
  type DragEndEvent,
  type useSensors,
} from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy } from "@dnd-kit/sortable";
import { useLessonDrag } from "./use-lesson-drag";
import { useMemo } from "react";
import { useNavigate, useFetcher } from "react-router";
import { useLessonSelectionClear } from "./use-lesson-selection-clear";

export function SectionGrid({
  currentCourse,
  data,
  sensors,
  handleSectionDragEnd,
  priorityFilter,
  iconFilter,
  todoFilter,
  searchQuery,
  viewMode,
  addLessonSectionId,
  insertAdjacentLessonId,
  insertPosition,
  editSectionId,
  addVideoToLessonId,
  editDescriptionLessonId,
  archiveSectionId,
  collapsedSections,
  toggleSection,
  lessonSelection,
  dispatch,
  submitEvent,
  navigate,
  startExportUpload,
  revealVideoFetcher,
  submitDeleteVideo,
  singleColumn = false,
}: {
  currentCourse: NonNullable<LoaderData["selectedCourse"]>;
  data: LoaderData;
  viewMode: "expanded" | "compact";
  singleColumn?: boolean;
  sensors: ReturnType<typeof useSensors>;
  handleSectionDragEnd: (
    sections: {
      id: string;
      lessons: {
        id: string;
        title?: string | null;
        path: string;
      }[];
    }[],
    draftId: string
  ) => (event: DragEndEvent) => void;
  priorityFilter: number[];
  iconFilter: string[];
  todoFilter: boolean;
  searchQuery: string;
  addLessonSectionId: string | null;
  insertAdjacentLessonId: string | null;
  insertPosition: "before" | "after" | null;
  editSectionId: string | null;
  addVideoToLessonId: string | null;
  editDescriptionLessonId: string | null;
  archiveSectionId: string | null;
  collapsedSections: ReadonlySet<string>;
  toggleSection: (sectionId: string) => void;
  lessonSelection: courseViewReducer.LessonSelection;
  dispatch: (action: courseViewReducer.Action) => void;
  submitEvent: (event: CourseEditorEvent) => void;
  navigate: ReturnType<typeof useNavigate>;
  startExportUpload: (videoId: string, path: string) => void;
  revealVideoFetcher: ReturnType<typeof useFetcher>;
  submitDeleteVideo: (videoId: string) => void;
}) {
  const displaySections = currentCourse.sections;

  const allSectionIds = useMemo(
    () => displaySections.map((s) => s.id),
    [displaySections]
  );

  const isReadOnly = !data.isDraft;

  const handleGridClick = useLessonSelectionClear(lessonSelection, dispatch);

  const {
    dropIndicator,
    activeLesson,
    bulkDragIds,
    onDragStart,
    onDragOver,
    onDragEnd,
    onDragCancel,
  } = useLessonDrag({
    sections: displaySections,
    submitEvent,
    onSectionDragEnd: handleSectionDragEnd(
      displaySections,
      data.selectedVersion?.id ?? ""
    ),
    lessonSelection,
    dispatch,
  });

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={onDragCancel}
    >
      <SortableContext items={allSectionIds} strategy={rectSortingStrategy}>
        <div
          className={cn(
            "grid grid-cols-1 gap-8",
            singleColumn
              ? "lg:grid-cols-1"
              : viewMode === "compact"
                ? "md:grid-cols-2 xl:grid-cols-3"
                : "lg:grid-cols-2"
          )}
          onClick={handleGridClick}
        >
          {displaySections.map((section) => (
            <SectionCard
              key={section.id}
              section={section}
              currentCourse={currentCourse}
              data={data}
              priorityFilter={priorityFilter}
              iconFilter={iconFilter}
              todoFilter={todoFilter}
              searchQuery={searchQuery}
              viewMode={viewMode}
              addLessonSectionId={addLessonSectionId}
              insertAdjacentLessonId={insertAdjacentLessonId}
              insertPosition={insertPosition}
              editSectionId={editSectionId}
              addVideoToLessonId={addVideoToLessonId}
              editDescriptionLessonId={editDescriptionLessonId}
              archiveSectionId={archiveSectionId}
              collapsedSections={collapsedSections}
              toggleSection={toggleSection}
              lessonSelection={lessonSelection}
              dispatch={dispatch}
              submitEvent={submitEvent}
              navigate={navigate}
              startExportUpload={startExportUpload}
              revealVideoFetcher={revealVideoFetcher}
              submitDeleteVideo={submitDeleteVideo}
              isReadOnly={isReadOnly}
              allSectionIds={allSectionIds}
              dropIndicator={dropIndicator}
              activeLesson={activeLesson}
              bulkDragIds={bulkDragIds}
            />
          ))}
        </div>
      </SortableContext>
      <DragOverlay>
        {activeLesson ? (
          <div className="rounded-md border bg-card px-2 py-1 text-sm shadow-lg flex items-center gap-2">
            <span>{activeLesson.title || activeLesson.path}</span>
            {bulkDragIds && bulkDragIds.size > 1 && (
              <span className="inline-flex items-center justify-center rounded-full bg-primary text-primary-foreground text-xs font-medium min-w-5 h-5 px-1.5">
                {bulkDragIds.size}
              </span>
            )}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
