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
  type TLShapeId,
  type TLUiContextMenuProps,
  useShowCollaborationUi,
} from "tldraw";
import { isLearningGoalShape } from "./learning-goal-shape-type";
import { usePlanningRuntime } from "./planning-context";
import type { PlanningRuntime } from "./planning-runtime";
import { SECTION_COLOUR_NAMES } from "./section-colours";

const titleCase = (word: string) => `${word[0]?.toUpperCase()}${word.slice(1)}`;

interface GoalBoxTarget {
  shapeId: TLShapeId;
  sectionId: string;
  deleted: boolean;
  renamed: boolean;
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
        sectionId: goal?.sectionId ?? shape.props.sectionId,
        deleted: !goal,
        renamed: goal !== undefined && goal.title !== shape.props.seenTitle,
      };
    },
    [editor, runtime]
  );
}

interface SelectedGoals {
  shapeIds: TLShapeId[];
  sectionIds: string[];
  priorities: number[];
}

function useSelectedGoals(
  runtime: PlanningRuntime | null
): SelectedGoals | null {
  const editor = useEditor();
  return useValue(
    "planning-diagram: context menu goals",
    () => {
      if (!runtime) return null;
      const selected = editor.getSelectedShapes().flatMap((shape) => {
        if (!isLearningGoalShape(shape)) return [];
        const goal = runtime.goal(shape.props.goalId);
        return goal ? [{ shapeId: shape.id, goal }] : [];
      });
      if (selected.length === 0) return null;
      return {
        shapeIds: selected.map((s) => s.shapeId),
        sectionIds: [...new Set(selected.map((s) => s.goal.sectionId))],
        priorities: [...new Set(selected.map((s) => s.goal.priority))],
      };
    },
    [editor, runtime]
  );
}

const PRIORITY_CHOICES = [1, 2, 3];

function SelectedGoalsMenu({
  runtime,
  goals,
}: {
  runtime: PlanningRuntime;
  goals: SelectedGoals;
}) {
  const editor = useEditor();
  const choose = (run: () => void) => () => {
    run();
    editor.menus.clearOpenMenus();
  };
  const sections = useValue(
    "planning-diagram: context menu sections",
    () => runtime.state.get().sections,
    [runtime]
  );
  const priorities = [
    ...new Set([...PRIORITY_CHOICES, ...goals.priorities]),
  ].sort((a, b) => a - b);
  const only = <T,>(values: readonly T[]) =>
    values.length === 1 ? values[0] : undefined;
  return (
    <TldrawUiMenuGroup id="planning-goals-fields">
      <TldrawUiMenuSubmenu
        id="planning-move-to-section"
        label="Move to Section"
      >
        <TldrawUiMenuGroup id="planning-move-to-section-list">
          {sections.map((section) => (
            <TldrawUiMenuCheckboxItem
              key={section.id}
              id={`planning-move-to-section-${section.id}`}
              label={section.title || "Untitled Section"}
              checked={only(goals.sectionIds) === section.id}
              onSelect={choose(() =>
                runtime.moveToSection(goals.shapeIds, section.id)
              )}
            />
          ))}
        </TldrawUiMenuGroup>
      </TldrawUiMenuSubmenu>
      <TldrawUiMenuSubmenu id="planning-priority" label="Priority">
        <TldrawUiMenuGroup id="planning-priority-list">
          {priorities.map((priority) => (
            <TldrawUiMenuCheckboxItem
              key={priority}
              id={`planning-priority-${priority}`}
              label={`P${priority}`}
              checked={only(goals.priorities) === priority}
              onSelect={choose(() =>
                runtime.setPriority(goals.shapeIds, priority)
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

export function PlanningContextMenu(props: TLUiContextMenuProps) {
  const editor = useEditor();
  const runtime = usePlanningRuntime();
  const target = useGoalBoxTarget(runtime);
  const selectedGoals = useSelectedGoals(runtime);
  const colour = useValue(
    "planning-diagram: context menu colour",
    () => (runtime && target ? runtime.colourOf(target.sectionId) : null),
    [runtime, target?.sectionId]
  );
  return (
    <DefaultContextMenu {...props}>
      {runtime && selectedGoals && (
        <SelectedGoalsMenu runtime={runtime} goals={selectedGoals} />
      )}
      {runtime && target && (
        <>
          <TldrawUiMenuGroup id="planning-goal-edit">
            {!target.deleted && (
              <TldrawUiMenuItem
                id="planning-rename-goal"
                label="Rename"
                onSelect={() => {
                  editor.setEditingShape(target.shapeId);
                }}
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
            <TldrawUiMenuSubmenu
              id="planning-section-colour"
              label="Section Colour"
            >
              <TldrawUiMenuGroup id="planning-section-colours">
                {SECTION_COLOUR_NAMES.map((name) => (
                  <TldrawUiMenuCheckboxItem
                    key={name}
                    id={`planning-section-colour-${name}`}
                    label={titleCase(name)}
                    checked={colour === name}
                    onSelect={() =>
                      runtime.setSectionColour(target.sectionId, name)
                    }
                  />
                ))}
              </TldrawUiMenuGroup>
            </TldrawUiMenuSubmenu>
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
      )}
      <TldrawMenuContentWithoutDuplicateDelete
        hideDelete={Boolean(runtime && target)}
      />
    </DefaultContextMenu>
  );
}
