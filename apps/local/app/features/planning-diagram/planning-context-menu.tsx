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
import { DEFAULT_PRIORITY } from "@/packages/planning-diagram/store";
import { isLearningGoalShape } from "./learning-goal-shape-type";
import { isLessonShape } from "./lesson-shape-type";
import { usePlanningRuntime } from "./planning-context";
import type { PlanningRuntime } from "./planning-runtime";
import {
  SECTION_COLOUR_NAMES,
  type SectionColourName,
} from "./section-colours";

const titleCase = (word: string) => `${word[0]?.toUpperCase()}${word.slice(1)}`;

interface GoalBoxTarget {
  shapeId: TLShapeId;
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
  return (
    <>
      {!target.deleted && (
        <TldrawUiMenuGroup id="planning-lesson-edit">
          <TldrawUiMenuItem
            id="planning-rename-lesson"
            label="Rename"
            onSelect={() => editOnceMenuCloses(editor, target.shapeId)}
          />
          <TldrawUiMenuItem
            id="planning-add-video"
            label="Add Video"
            onSelect={() => runtime.videos.requestAdd(target.lessonId)}
          />
        </TldrawUiMenuGroup>
      )}
      {!target.deleted && (
        <LessonMoveMenu runtime={runtime} lessonId={target.lessonId} />
      )}
      <TldrawUiMenuGroup id="planning-lesson-danger">
        <TldrawUiMenuItem
          id="planning-remove-lesson-from-diagram"
          label="Remove from Diagram"
          onSelect={() => runtime.removeFromDiagram([target.shapeId])}
        />
        {!target.deleted && (
          <TldrawUiMenuItem
            id="planning-delete-lesson"
            label="Delete"
            onSelect={() => runtime.lessonDeletion.ask(target.shapeId)}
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
        disabled={place.first}
        onSelect={() => runtime.moveLesson(lessonId, "up")}
      />
      <TldrawUiMenuItem
        id="planning-move-lesson-down"
        label="Move Down"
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
  return (
    <>
      <TldrawUiMenuGroup id="planning-goal-edit">
        {!target.deleted && (
          <TldrawUiMenuItem
            id="planning-rename-goal"
            label="Rename"
            onSelect={() => editOnceMenuCloses(editor, target.shapeId)}
          />
        )}
        {!target.deleted && (
          <TldrawUiMenuItem
            id="planning-edit-goal-description"
            label="Edit Description"
            onSelect={() => runtime.editDescription(target.shapeId)}
          />
        )}
        {target.renamed && (
          <TldrawUiMenuItem
            id="planning-accept-rename"
            label="Accept Rename"
            onSelect={() => runtime.acknowledgeRename(target.shapeId)}
          />
        )}
        {target.deleted && (
          <TldrawUiMenuItem
            id="planning-restore-goal"
            label="Restore to Database"
            onSelect={() => runtime.restoreBox(target.shapeId)}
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
      <TldrawUiMenuGroup id="planning-goal-danger">
        {target.deleted ? (
          <TldrawUiMenuItem
            id="planning-remove-from-diagram"
            label="Remove from Diagram"
            onSelect={() => runtime.removeFromDiagram([target.shapeId])}
          />
        ) : (
          <TldrawUiMenuItem
            id="planning-delete-goal"
            label="Delete"
            onSelect={() => runtime.requestDeletion([target.shapeId])}
          />
        )}
      </TldrawUiMenuGroup>
    </>
  );
}

export function PlanningContextMenu(props: TLUiContextMenuProps) {
  const runtime = usePlanningRuntime();
  const target = useGoalBoxTarget(runtime);
  const lessonTarget = useLessonBoxTarget(runtime);
  const selection = useSelectedPriorities(runtime);
  return (
    <DefaultContextMenu {...props}>
      {runtime && selection && (
        <SelectedPriorityMenu runtime={runtime} selection={selection} />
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
