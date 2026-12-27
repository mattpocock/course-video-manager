import { type DependencyLessonItem } from "@/components/dependency-selector";
import { SectionModals } from "./section-modals";
import { Badge } from "@/components/ui/badge";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import { courseViewReducer } from "@/features/course-view/course-view-reducer";
import type { CourseEditorEvent } from "@/services/course-editor-service";
import { SortableLessonItem } from "./sortable-lesson-item";
import { SortableSectionItem } from "./sortable-section-item";
import { SectionDescriptionEditor } from "./section-description-editor";
import { SectionLearningGoals } from "./section-learning-goals";
import { SectionTitleRow } from "./section-title-row";
import { useCourseViewVisibility } from "./course-view-visibility";
import { SectionContextMenuItems } from "./section-context-menu";
import { filterLessons, calcSectionDuration } from "./section-grid-utils";
import { type LoaderData } from "./course-view-types";
import { formatDuration } from "@/lib/format-duration";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import type { useLessonDrag } from "./use-lesson-drag";
import { ChevronRight, GripVertical } from "lucide-react";
import { Fragment } from "react";
import type { useNavigate, useFetcher } from "react-router";

/** Insertion indicator shown at the drop anchor during a cross-section drag. */
function DropLine() {
  return <div className="h-0.5 my-0.5 rounded-full bg-primary" />;
}

type LessonDragState = ReturnType<typeof useLessonDrag>;

export function SectionCard({
  section,
  currentCourse,
  data,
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
  isReadOnly,
  allSectionIds,
  allFlatLessons,
  dependencyMap,
  dropIndicator,
  activeLesson,
  bulkDragIds,
}: {
  section: NonNullable<LoaderData["selectedCourse"]>["sections"][number];
  currentCourse: NonNullable<LoaderData["selectedCourse"]>;
  data: LoaderData;
  isReadOnly: boolean;
  viewMode: "expanded" | "compact";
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
  allSectionIds: string[];
  allFlatLessons: DependencyLessonItem[];
  dependencyMap: Record<string, string[]>;
  dropIndicator: LessonDragState["dropIndicator"];
  activeLesson: LessonDragState["activeLesson"];
  bulkDragIds: LessonDragState["bulkDragIds"];
}) {
  const { effective: visibility } = useCourseViewVisibility();

  const lessons = section.lessons;

  const { filteredLessons, hasActiveFilters } = filterLessons(lessons, {
    priorityFilter,
    iconFilter,
    todoFilter,
    searchQuery,
  });

  const sectionDuration = calcSectionDuration(lessons);

  return (
    <SortableSectionItem
      key={section.id}
      id={section.id}
      compact={viewMode === "compact"}
    >
      {(dragHandleListeners) => (
        <>
          <ContextMenu>
            <ContextMenuTrigger asChild>
              <div className="cursor-context-menu">
                <div
                  className={cn(
                    viewMode !== "compact" && "border-b bg-muted/30"
                  )}
                >
                  <div
                    className={
                      viewMode === "compact" ? "px-2 py-1" : "px-4 py-3"
                    }
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        {!isReadOnly && (
                          <button
                            className="cursor-grab active:cursor-grabbing text-muted-foreground/50 hover:text-muted-foreground touch-none"
                            {...dragHandleListeners}
                          >
                            <GripVertical className="w-4 h-4" />
                          </button>
                        )}
                        <SectionTitleRow
                          section={section}
                          isReadOnly={isReadOnly}
                          editSectionId={editSectionId}
                          dispatch={dispatch}
                          submitEvent={submitEvent}
                          navigateTo={`/courses/${currentCourse.id}/sections/${section.id}`}
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        {viewMode === "expanded" && (
                          <Badge variant="secondary" className="text-[10px]">
                            {formatDuration(sectionDuration)}
                          </Badge>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSection(section.id);
                          }}
                          className="text-muted-foreground/50 hover:text-muted-foreground transition-colors p-0.5"
                        >
                          <ChevronRight
                            className={cn(
                              "w-4 h-4 transition-transform",
                              (!collapsedSections.has(section.id) ||
                                searchQuery) &&
                                "rotate-90"
                            )}
                          />
                        </button>
                      </div>
                    </div>
                  </div>
                  {viewMode === "expanded" &&
                    visibility.sectionDescriptions && (
                      <SectionDescriptionEditor
                        sectionId={section.id}
                        sectionRev={section.rev}
                        description={section.description ?? ""}
                        isReadOnly={isReadOnly}
                        submitEvent={submitEvent}
                      />
                    )}
                </div>
                {visibility.learningGoals &&
                  (!collapsedSections.has(section.id) || searchQuery) && (
                    <SectionLearningGoals
                      learningGoals={section.learningGoals}
                      showDescriptions={visibility.learningGoalDescriptions}
                    />
                  )}
                {visibility.lessons &&
                  (!collapsedSections.has(section.id) || searchQuery) && (
                    <div
                      className={viewMode === "compact" ? "px-2 py-1" : "p-2"}
                    >
                      <SortableContext
                        items={lessons.map((l) => l.id)}
                        strategy={verticalListSortingStrategy}
                      >
                        {hasActiveFilters && filteredLessons.length === 0 && (
                          <p className="text-xs text-muted-foreground text-center py-3">
                            No matching lessons
                          </p>
                        )}
                        {filteredLessons.map((lesson, lessonIndex) => (
                          <Fragment key={lesson.id}>
                            {dropIndicator?.targetSectionId === section.id &&
                              dropIndicator.beforeLessonId === lesson.id && (
                                <DropLine />
                              )}
                            <SortableLessonItem
                              courseId={currentCourse.id}
                              lesson={lesson}
                              lessonIndex={lessonIndex}
                              section={section}
                              data={data}
                              navigate={navigate}
                              allFlatLessons={allFlatLessons}
                              addVideoToLessonId={addVideoToLessonId}
                              editDescriptionLessonId={editDescriptionLessonId}
                              dispatch={dispatch}
                              submitEvent={submitEvent}
                              startExportUpload={startExportUpload}
                              revealVideoFetcher={revealVideoFetcher}
                              submitDeleteVideo={submitDeleteVideo}
                              allSections={currentCourse.sections}
                              dependencyMap={dependencyMap}
                              compact={viewMode === "compact"}
                              isSelected={
                                lessonSelection?.sectionId === section.id &&
                                lessonSelection.lessonIds.has(lesson.id)
                              }
                              isBulkDragPeer={
                                bulkDragIds != null &&
                                bulkDragIds.has(lesson.id) &&
                                lesson.id !== activeLesson?.id
                              }
                            />
                          </Fragment>
                        ))}
                        {dropIndicator?.targetSectionId === section.id &&
                          dropIndicator.beforeLessonId === null && <DropLine />}
                      </SortableContext>
                    </div>
                  )}
              </div>
            </ContextMenuTrigger>
            <SectionContextMenuItems
              courseId={currentCourse.id}
              section={section}
              lessons={lessons}
              allSectionIds={allSectionIds}
              isReadOnly={isReadOnly}
              dispatch={dispatch}
              submitEvent={submitEvent}
            />
          </ContextMenu>
          <SectionModals
            sectionId={section.id}
            sectionTitle={section.title}
            lessonCount={lessons.length}
            addLessonSectionId={addLessonSectionId}
            insertAdjacentLessonId={insertAdjacentLessonId}
            insertPosition={insertPosition}
            archiveSectionId={archiveSectionId}
            dispatch={dispatch}
            submitEvent={submitEvent}
          />
        </>
      )}
    </SortableSectionItem>
  );
}
