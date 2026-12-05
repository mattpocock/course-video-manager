import {
  DefaultContextMenu,
  DefaultContextMenuContent,
  TldrawUiMenuCheckboxItem,
  TldrawUiMenuGroup,
  TldrawUiMenuItem,
  TldrawUiMenuSubmenu,
  useEditor,
  useValue,
  type TLShapeId,
  type TLUiContextMenuProps,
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

export function PlanningContextMenu(props: TLUiContextMenuProps) {
  const editor = useEditor();
  const runtime = usePlanningRuntime();
  const target = useGoalBoxTarget(runtime);
  const colour = useValue(
    "planning-diagram: context menu colour",
    () => (runtime && target ? runtime.colourOf(target.sectionId) : null),
    [runtime, target?.sectionId]
  );
  return (
    <DefaultContextMenu {...props}>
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
                label="Delete…"
                onSelect={() => runtime.requestDeletion([target.shapeId])}
              />
            )}
          </TldrawUiMenuGroup>
        </>
      )}
      <DefaultContextMenuContent />
    </DefaultContextMenu>
  );
}
