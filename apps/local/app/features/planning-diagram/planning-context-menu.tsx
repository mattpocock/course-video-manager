import {
  ArrangeMenuSubmenu,
  ConversionsMenuGroup,
  CopyMenuItem,
  CursorChatItem,
  CutMenuItem,
  DefaultContextMenu,
  DeleteMenuItem,
  DuplicateMenuItem,
  EditMenuSubmenu,
  MoveToPageMenu,
  PasteMenuItem,
  ReorderMenuSubmenu,
  SelectAllMenuItem,
  TldrawUiMenuCheckboxItem,
  TldrawUiMenuGroup,
  TldrawUiMenuItem,
  TldrawUiMenuSubmenu,
  useEditor,
  useValue,
  type Editor,
  type TLShapeId,
  type TLUiContextMenuProps,
  useShowCollaborationUi,
} from "tldraw";
import { Check, Link2, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { STANDARD_ACTIONS } from "@/features/action-menu/standard-actions";
import { copyEntityLinkActions } from "@/features/entity-links/copy-entity-link-actions";
import type { EntityRef } from "@/features/entity-links/entity-deep-link";
import { DEFAULT_PRIORITY } from "@/packages/planning-diagram/store";
import { isLearningGoalShape } from "./learning-goal-shape-type";
import { isLessonShape } from "./lesson-shape-type";
import { usePlanningCourseId, usePlanningRuntime } from "./planning-context";
import type { PlanningRuntime } from "./planning-runtime";
import {
  SECTION_COLOUR_NAMES,
  type SectionColourName,
} from "./section-colours";

const titleCase = (word: string) => `${word[0]?.toUpperCase()}${word.slice(1)}`;

const menuIcon = (Icon: LucideIcon) => (
  <div className="flex items-center justify-center">
    <Icon className="size-[15px]" />
  </div>
);

function CopyLinkGroup({
  id,
  entity,
}: {
  id: string;
  entity: EntityRef | null;
}) {
  const [copyLink] = copyEntityLinkActions(entity);
  if (!copyLink) return null;
  return (
    <TldrawUiMenuGroup id={id}>
      <TldrawUiMenuItem
        id={`${id}-link`}
        label={copyLink.label}
        iconLeft={menuIcon(Link2)}
        disabled={copyLink.disabled}
        onSelect={copyLink.onSelect}
      />
    </TldrawUiMenuGroup>
  );
}

interface GoalBoxTarget {
  shapeId: TLShapeId;
  goalId: string;
  sectionId: string | null;
  deleted: boolean;
  renamed: boolean;
}

function editOnceMenuCloses(editor: Editor, shapeId: TLShapeId) {
  const menuIsOpen = () =>
    editor.getContainer().querySelector('[data-testid="context-menu"]');
  const tryEdit = () => {
    if (menuIsOpen()) {
      editor.timers.requestAnimationFrame(tryEdit);
      return;
    }
    editor.timers.setTimeout(() => editor.setEditingShape(shapeId), 0);
  };
  tryEdit();
}

function useGoalBoxTarget(
  runtime: PlanningRuntime | null
): GoalBoxTarget | null {
  const editor = useEditor();
  return useValue(
    "planning-diagram: context menu target",
    () => {
      const [onlyId, ...rest] = editor.getSelectedShapeIds();
      if (!runtime || !onlyId || rest.length > 0) return null;
      const shape = editor.getShape(onlyId);
      if (!isLearningGoalShape(shape)) return null;
      const goal = runtime.goal(shape.props.goalId);
      return {
        shapeId: shape.id,
        goalId: shape.props.goalId,
        sectionId: goal ? goal.sectionId : shape.props.sectionId || null,
        deleted: !goal,
        renamed: goal !== undefined && goal.title !== shape.props.seenTitle,
      };
    },
    [editor, runtime]
  );
}

interface LessonBoxTarget {
  shapeId: TLShapeId;
  lessonId: string;
  deleted: boolean;
}

function useLessonBoxTarget(
  runtime: PlanningRuntime | null
): LessonBoxTarget | null {
  const editor = useEditor();
  return useValue(
    "planning-diagram: context menu lesson",
    () => {
      const [onlyId, ...rest] = editor.getSelectedShapeIds();
      if (!runtime || !onlyId || rest.length > 0) return null;
      const shape = editor.getShape(onlyId);
      if (!isLessonShape(shape)) return null;
      return {
        shapeId: shape.id,
        lessonId: shape.props.lessonId,
        deleted: runtime.lesson(shape.props.lessonId) === undefined,
      };
    },
    [editor, runtime]
  );
}

function LessonBoxMenu({
  runtime,
  target,
}: {
  runtime: PlanningRuntime;
  target: LessonBoxTarget;
}) {
  const editor = useEditor();
  const courseId = usePlanningCourseId();
  const sectionId = runtime.lesson(target.lessonId)?.sectionId;
  return (
    <>
      {!target.deleted && (
        <TldrawUiMenuGroup id="planning-lesson-edit">
          <TldrawUiMenuItem
            id="planning-rename-lesson"
            label="Rename"
            iconLeft={menuIcon(STANDARD_ACTIONS.rename.icon)}
            onSelect={() => editOnceMenuCloses(editor, target.shapeId)}
          />
        </TldrawUiMenuGroup>
      )}
      {!target.deleted && (
        <TldrawUiMenuGroup id="planning-lesson-create">
          <TldrawUiMenuItem
            id="planning-add-video"
            label="Add Video"
            iconLeft={menuIcon(STANDARD_ACTIONS.add.icon)}
            onSelect={() => runtime.videos.requestAdd(target.lessonId)}
          />
        </TldrawUiMenuGroup>
      )}
      {!target.deleted && (
        <LessonMoveMenu runtime={runtime} lessonId={target.lessonId} />
      )}
      {!target.deleted && (
        <CopyLinkGroup
          id="planning-lesson-copy"
          entity={
            courseId && sectionId
              ? {
                  type: "lesson",
                  id: runtime.store.savedLessonId(target.lessonId),
                  courseId,
                  sectionId,
                }
              : null
          }
        />
      )}
      <TldrawUiMenuGroup id="planning-lesson-danger">
        <TldrawUiMenuItem
          id="planning-remove-lesson-from-diagram"
          label="Remove from Diagram"
          iconLeft={menuIcon(STANDARD_ACTIONS.removeFrom.icon)}
          onSelect={() => runtime.removeFromDiagram([target.shapeId])}
        />
        {!target.deleted && (
          <TldrawUiMenuItem
            id="planning-delete-lesson"
            label="Delete"
            iconLeft={menuIcon(STANDARD_ACTIONS.delete.icon)}
            onSelect={() => runtime.lessonDeletion.ask([target.shapeId])}
          />
        )}
      </TldrawUiMenuGroup>
    </>
  );
}

function LessonMoveMenu({
  runtime,
  lessonId,
}: {
  runtime: PlanningRuntime;
  lessonId: string;
}) {
  const place = useValue(
    "planning-diagram: context menu lesson place",
    () => {
      const { lessons, sections } = runtime.state.get();
      const lesson = lessons.find((l) => l.id === lessonId);
      if (!lesson) return null;
      const siblings = lessons.filter((l) => l.sectionId === lesson.sectionId);
      return {
        first: siblings[0]?.id === lessonId,
        last: siblings.at(-1)?.id === lessonId,
        otherSections: sections.filter((s) => s.id !== lesson.sectionId),
      };
    },
    [runtime, lessonId]
  );
  if (!place) return null;
  return (
    <TldrawUiMenuGroup id="planning-lesson-move">
      <TldrawUiMenuItem
        id="planning-move-lesson-up"
        label="Move Up"
        iconLeft={menuIcon(STANDARD_ACTIONS.moveUp.icon)}
        disabled={place.first}
        onSelect={() => runtime.moveLesson(lessonId, "up")}
      />
      <TldrawUiMenuItem
        id="planning-move-lesson-down"
        label="Move Down"
        iconLeft={menuIcon(STANDARD_ACTIONS.moveDown.icon)}
        disabled={place.last}
        onSelect={() => runtime.moveLesson(lessonId, "down")}
      />
      {place.otherSections.length > 0 && (
        <TldrawUiMenuSubmenu
          id="planning-lesson-move-to-section"
          label="Move to Section"
        >
          <TldrawUiMenuGroup id="planning-lesson-sections">
            {place.otherSections.map((section) => (
              <TldrawUiMenuItem
                key={section.id}
                id={`planning-move-lesson-to-${section.id}`}
                label={section.title}
                onSelect={() =>
                  runtime.moveLessonToSection(lessonId, section.id)
                }
              />
            ))}
          </TldrawUiMenuGroup>
        </TldrawUiMenuSubmenu>
      )}
    </TldrawUiMenuGroup>
  );
}

interface SelectedPriorities {
  shapeIds: TLShapeId[];
  priorities: number[];
  hasLessons: boolean;
}

function useSelectedPriorities(
  runtime: PlanningRuntime | null
): SelectedPriorities | null {
  const editor = useEditor();
  return useValue(
    "planning-diagram: context menu priorities",
    () => {
      if (!runtime) return null;
      const selected = editor.getSelectedShapes().flatMap((shape) => {
        if (isLearningGoalShape(shape)) {
          const goal = runtime.goal(shape.props.goalId);
          return goal
            ? [{ shapeId: shape.id, priority: goal.priority, lesson: false }]
            : [];
        }
        if (isLessonShape(shape)) {
          const lesson = runtime.lesson(shape.props.lessonId);
          return lesson
            ? [
                {
                  shapeId: shape.id,
                  priority: lesson.priority ?? DEFAULT_PRIORITY,
                  lesson: true,
                },
              ]
            : [];
        }
        return [];
      });
      if (selected.length === 0) return null;
      return {
        shapeIds: selected.map((s) => s.shapeId),
        priorities: [...new Set(selected.map((s) => s.priority))],
        hasLessons: selected.some((s) => s.lesson),
      };
    },
    [editor, runtime]
  );
}

function useSwappableGoals(
  runtime: PlanningRuntime | null
): TLShapeId[] | null {
  const editor = useEditor();
  return useValue(
    "planning-diagram: context menu swap",
    () => {
      const shapeIds = editor.getSelectedShapeIds();
      return runtime?.canSwapGoals(shapeIds) ? shapeIds : null;
    },
    [editor, runtime]
  );
}

function SwapGoalsMenu({
  runtime,
  shapeIds,
}: {
  runtime: PlanningRuntime;
  shapeIds: TLShapeId[];
}) {
  return (
    <TldrawUiMenuGroup id="planning-goal-swap">
      <TldrawUiMenuItem
        id="planning-swap-goals"
        label={STANDARD_ACTIONS.swap.label}
        iconLeft={menuIcon(STANDARD_ACTIONS.swap.icon)}
        onSelect={() => runtime.swapGoals(shapeIds)}
      />
    </TldrawUiMenuGroup>
  );
}

const PRIORITY_CHOICES = [1, 2, 3];

function SelectedPriorityMenu({
  runtime,
  selection,
}: {
  runtime: PlanningRuntime;
  selection: SelectedPriorities;
}) {
  const editor = useEditor();
  const choose = (run: () => void) => () => {
    run();
    editor.menus.clearOpenMenus();
  };
  const priorities = [
    ...new Set([
      ...PRIORITY_CHOICES,
      ...(selection.hasLessons ? [] : selection.priorities),
    ]),
  ].sort((a, b) => a - b);
  const only = <T,>(values: readonly T[]) =>
    values.length === 1 ? values[0] : undefined;
  return (
    <TldrawUiMenuGroup id="planning-priority-fields">
      <TldrawUiMenuSubmenu id="planning-priority" label="Priority">
        <TldrawUiMenuGroup id="planning-priority-list">
          {priorities.map((priority) => (
            <TldrawUiMenuCheckboxItem
              key={priority}
              id={`planning-priority-${priority}`}
              label={`P${priority}`}
              checked={only(selection.priorities) === priority}
              onSelect={choose(() =>
                runtime.setPriority(selection.shapeIds, priority)
              )}
            />
          ))}
        </TldrawUiMenuGroup>
      </TldrawUiMenuSubmenu>
    </TldrawUiMenuGroup>
  );
}

function TldrawMenuContentWithoutDuplicateDelete({
  hideDelete,
}: {
  hideDelete: boolean;
}) {
  const editor = useEditor();
  const showCollaborationUi = useShowCollaborationUi();
  const isSinglePageMode = useValue(
    "planning-diagram: single page mode",
    () => editor.options.maxPages <= 1,
    [editor]
  );
  return (
    <>
      {showCollaborationUi && (
        <TldrawUiMenuGroup id="cursor-chat">
          <CursorChatItem />
        </TldrawUiMenuGroup>
      )}
      <TldrawUiMenuGroup id="modify">
        <EditMenuSubmenu />
        <ArrangeMenuSubmenu />
        <ReorderMenuSubmenu />
        {!isSinglePageMode && <MoveToPageMenu />}
      </TldrawUiMenuGroup>
      <TldrawUiMenuGroup id="clipboard">
        <CutMenuItem />
        <CopyMenuItem />
        <PasteMenuItem />
        <DuplicateMenuItem />
        {!hideDelete && <DeleteMenuItem />}
      </TldrawUiMenuGroup>
      <ConversionsMenuGroup />
      <TldrawUiMenuGroup id="select-all">
        <SelectAllMenuItem />
      </TldrawUiMenuGroup>
    </>
  );
}

function SectionColourMenu({
  runtime,
  sectionId,
  colour,
}: {
  runtime: PlanningRuntime;
  sectionId: string;
  colour: SectionColourName | null;
}) {
  return (
    <TldrawUiMenuSubmenu id="planning-section-colour" label="Section Colour">
      <TldrawUiMenuGroup id="planning-section-colours">
        {SECTION_COLOUR_NAMES.map((name) => (
          <TldrawUiMenuCheckboxItem
            key={name}
            id={`planning-section-colour-${name}`}
            label={titleCase(name)}
            checked={colour === name}
            onSelect={() => runtime.setSectionColour(sectionId, name)}
          />
        ))}
      </TldrawUiMenuGroup>
    </TldrawUiMenuSubmenu>
  );
}

function GoalBoxMenu({
  runtime,
  target,
}: {
  runtime: PlanningRuntime;
  target: GoalBoxTarget;
}) {
  const editor = useEditor();
  const colour = useValue(
    "planning-diagram: context menu colour",
    () => runtime.colourOf(target.sectionId),
    [runtime, target.sectionId]
  );
  const courseId = usePlanningCourseId();
  return (
    <>
      <TldrawUiMenuGroup id="planning-goal-edit">
        {!target.deleted && (
          <TldrawUiMenuItem
            id="planning-rename-goal"
            label="Rename"
            iconLeft={menuIcon(STANDARD_ACTIONS.rename.icon)}
            onSelect={() => editOnceMenuCloses(editor, target.shapeId)}
          />
        )}
        {!target.deleted && (
          <TldrawUiMenuItem
            id="planning-edit-goal-description"
            label="Edit Description"
            iconLeft={menuIcon(STANDARD_ACTIONS.edit.icon)}
            onSelect={() => runtime.editDescription(target.shapeId)}
          />
        )}
        {target.renamed && (
          <TldrawUiMenuItem
            id="planning-accept-rename"
            label="Accept Rename"
            iconLeft={menuIcon(Check)}
            onSelect={() => runtime.acknowledgeRename(target.shapeId)}
          />
        )}
        {target.sectionId !== null && (
          <SectionColourMenu
            runtime={runtime}
            sectionId={target.sectionId}
            colour={colour}
          />
        )}
      </TldrawUiMenuGroup>
      {!target.deleted && (
        <CopyLinkGroup
          id="planning-goal-copy"
          entity={
            courseId
              ? { type: "learning-goal", id: target.goalId, courseId }
              : null
          }
        />
      )}
      <TldrawUiMenuGroup id="planning-goal-danger">
        {target.deleted ? (
          <TldrawUiMenuItem
            id="planning-remove-from-diagram"
            label="Remove from Diagram"
            iconLeft={menuIcon(STANDARD_ACTIONS.removeFrom.icon)}
            onSelect={() => runtime.removeFromDiagram([target.shapeId])}
          />
        ) : (
          <TldrawUiMenuItem
            id="planning-delete-goal"
            label="Delete"
            iconLeft={menuIcon(STANDARD_ACTIONS.delete.icon)}
            onSelect={() => runtime.requestDeletion([target.shapeId])}
          />
        )}
      </TldrawUiMenuGroup>
    </>
  );
}

function CanvasAddMenuAtRightClickedPoint({
  runtime,
}: {
  runtime: PlanningRuntime;
}) {
  const editor = useEditor();
  const [rightClickedPoint] = useState(() => {
    const { x, y } = editor.inputs.getCurrentPagePoint();
    return { x, y };
  });
  const sections = useValue(
    "planning-diagram: context menu sections",
    () => runtime.state.get().sections,
    [runtime]
  );
  const thenEdit = (shapeId: TLShapeId | undefined) => {
    if (!shapeId) return;
    editor.setEditingShape(null);
    editOnceMenuCloses(editor, shapeId);
  };
  return (
    <TldrawUiMenuGroup id="planning-canvas-add">
      <TldrawUiMenuSubmenu
        id="planning-add-lesson-here"
        label="Add Lesson here"
        disabled={sections.length === 0}
      >
        <TldrawUiMenuGroup id="planning-add-lesson-sections">
          {sections.map((section) => (
            <TldrawUiMenuItem
              key={section.id}
              id={`planning-add-lesson-in-${section.id}`}
              label={section.title}
              onSelect={() =>
                thenEdit(runtime.addLessonAt(section.id, rightClickedPoint))
              }
            />
          ))}
        </TldrawUiMenuGroup>
      </TldrawUiMenuSubmenu>
      <TldrawUiMenuItem
        id="planning-add-goal-here"
        label="Add Learning Goal here"
        iconLeft={menuIcon(STANDARD_ACTIONS.add.icon)}
        onSelect={() => thenEdit(runtime.createGoal(rightClickedPoint))}
      />
    </TldrawUiMenuGroup>
  );
}

function useOnEditableEmptyCanvas() {
  const editor = useEditor();
  return useValue(
    "planning-diagram: context menu on editable empty canvas",
    () => !editor.getIsReadonly() && editor.getSelectedShapeIds().length === 0,
    [editor]
  );
}

export function PlanningContextMenu(props: TLUiContextMenuProps) {
  const runtime = usePlanningRuntime();
  const target = useGoalBoxTarget(runtime);
  const lessonTarget = useLessonBoxTarget(runtime);
  const selection = useSelectedPriorities(runtime);
  const swappable = useSwappableGoals(runtime);
  const onEditableEmptyCanvas = useOnEditableEmptyCanvas();
  return (
    <DefaultContextMenu {...props}>
      {runtime && onEditableEmptyCanvas && (
        <CanvasAddMenuAtRightClickedPoint runtime={runtime} />
      )}
      {runtime && selection && (
        <SelectedPriorityMenu runtime={runtime} selection={selection} />
      )}
      {runtime && swappable && (
        <SwapGoalsMenu runtime={runtime} shapeIds={swappable} />
      )}
      {runtime && lessonTarget && (
        <LessonBoxMenu runtime={runtime} target={lessonTarget} />
      )}
      {runtime && target && <GoalBoxMenu runtime={runtime} target={target} />}
      <TldrawMenuContentWithoutDuplicateDelete
        hideDelete={Boolean(runtime && (target || lessonTarget))}
      />
    </DefaultContextMenu>
  );
}
