import type { HostPaletteCommand } from "@/features/diagrams/palette/use-palette";
import type { PlanningRuntime } from "./planning-runtime";
import { NO_LESSON_GROUP, type TrayFolding } from "./tray-folding";

const count = (n: number) => ` (${n})`;

export function planningPaletteCommands(
  runtime: PlanningRuntime,
  folding: TrayFolding
): HostPaletteCommand[] {
  const drift = runtime.drift.get();
  const strays = runtime.ambiguityFlags
    .get()
    .filter((flag) => flag.kind === "goal-outside-own-lesson").length;
  const sync = runtime.lessonDependencySync.plan.get();
  const commands: (HostPaletteCommand | false)[] = [
    drift.ghostDependencies.length > 0 && {
      id: "add-missing-arrows",
      label: `Add all missing arrows${count(drift.ghostDependencies.length)}`,
      hint: "Draw every dependency the database has between placed goals",
      icon: "move-right",
      run: () => runtime.addAllMissingArrows(),
    },
    drift.unplacedGoals.length > 0 && {
      id: "add-missing-goals",
      label: `Add missing learning goals${count(drift.unplacedGoals.length)}`,
      hint: "Place every unplaced goal in a tidy column",
      icon: "layout-list",
      run: () => runtime.placeMissingGoals(),
    },
    drift.unplacedLessons.length > 0 && {
      id: "add-missing-lessons",
      label: `Add missing Lessons${count(drift.unplacedLessons.length)}`,
      hint: "Place every Lesson with no box near its Section's goals",
      icon: "square-dashed",
      run: () => runtime.placeMissingLessons(),
    },
    drift.invalidArrows.length > 0 && {
      id: "delete-invalid-arrows",
      label: `Delete all invalid arrows${count(drift.invalidArrows.length)}`,
      hint: "Remove arrows whose goal or dependency was deleted",
      icon: "trash-2",
      run: () => runtime.deleteAllInvalidArrows(),
    },
    drift.deletedGoalBoxes.length > 0 && {
      id: "remove-deleted-goals",
      label: `Remove deleted goals from diagram${count(drift.deletedGoalBoxes.length)}`,
      hint: "Take the red boxes off the canvas",
      icon: "eraser",
      run: () =>
        runtime.removeFromDiagram(drift.deletedGoalBoxes.map((b) => b.shapeId)),
    },
    drift.deletedLessonBoxes.length > 0 && {
      id: "remove-deleted-lessons",
      label: `Remove deleted Lessons from diagram${count(drift.deletedLessonBoxes.length)}`,
      hint: "Take the boxes of archived Lessons off the canvas",
      icon: "eraser",
      run: () =>
        runtime.removeFromDiagram(
          drift.deletedLessonBoxes.map((b) => b.shapeId)
        ),
    },
    strays > 0 && {
      id: "move-goals-into-lessons",
      label: `Move goals into their Lessons${count(strays)}`,
      hint: "Move each goal box outside its Lesson's box inside it",
      icon: "log-in",
      run: () => runtime.moveGoalsIntoLessons(),
    },
    sync.length > 0 && {
      id: "sync-lesson-dependencies",
      label: `Sync Lesson Dependencies${count(sync.length)}`,
      hint: "Give each Lesson the Lesson Dependencies its goals imply, after showing what changes",
      icon: "refresh-cw",
      run: () => runtime.lessonDependencySync.open(),
    },
    runtime.lessonDependencySync.canUndo.get() && {
      id: "undo-sync-lesson-dependencies",
      label: "Undo Sync Lesson Dependencies",
      hint: "Put back each Lesson's Lesson Dependencies from before the sync",
      icon: "undo-2",
      run: () => runtime.lessonDependencySync.undo(),
    },
    drift.renamedBoxes.length > 0 && {
      id: "accept-renames",
      label: `Accept all renames${count(drift.renamedBoxes.length)}`,
      hint: "Clear the Renamed badges",
      icon: "check",
      run: () => runtime.acknowledgeAllRenames(),
    },
    {
      id: "tidy-layout",
      label: "Tidy up layout",
      hint: "Line goals up in columns, prerequisites to the left",
      icon: "network",
      run: () => runtime.tidyLayout(),
    },
    runtime.descriptions.shown.get()
      ? {
          id: "hide-descriptions",
          label: "Hide descriptions",
          hint: "Show goal boxes with their titles alone",
          icon: "eye-off",
          run: () => runtime.descriptions.toggle(),
        }
      : {
          id: "show-descriptions",
          label: "Show descriptions",
          hint: "Show each goal's description under its title",
          icon: "eye",
          run: () => runtime.descriptions.toggle(),
        },
    {
      id: "fold-all-sections",
      label: "Fold all Sections",
      hint: "Hide every Section's goals in the Unplaced goals tray",
      icon: "chevrons-down-up",
      run: () =>
        folding.foldAll([
          NO_LESSON_GROUP,
          ...runtime.state.get().sections.map((s) => s.id),
        ]),
    },
    {
      id: "unfold-all-sections",
      label: "Unfold all Sections",
      hint: "Show every Section's goals in the Unplaced goals tray",
      icon: "chevrons-up-down",
      run: () => folding.unfoldAll(),
    },
    {
      id: "new-goal",
      label: "New learning goal",
      hint: "A new goal with no Lesson, in the middle of the view",
      icon: "plus",
      run: () => runtime.createGoal(),
    },
  ];
  return commands.filter((command) => command !== false);
}
