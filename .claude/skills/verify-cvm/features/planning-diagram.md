# Planning Diagram

A Course's one tldraw canvas of its Learning Goals. Arrows between two goal
boxes are its Learning Goal Dependencies, and editing a box edits the goal
itself. The layout (box positions, notes, drawings, free arrows, Section
colours) is saved per Course in `planning_diagram`.

## Sub-features

- **Unplaced goals tray** — every goal with no box, and every Lesson with
  no box. Clicking a goal places it in view. A "No Lesson" group comes first:
  the goals with no Lesson (and so no Section), in a neutral grey, with the
  `New learning goal` button (a new goal has no Lesson). Then each Section,
  its Lessons in order, and under each Lesson its goals with no box. A Lesson
  with no box is a dashed, draggable row: drag it onto the canvas (or click
  it) to place its box with those goals inside it. Every Lesson is listed, in
  Course order: a placed one with a filled `Placed` pill, and clicking it
  selects its box and brings it into view (placing nothing). Each Lesson has
  a grip: dragging it shows a line in the Section's colour where it will
  land, and a placed Lesson's box stays where it is. Let go in its own Section and it takes that place (WRITES the Draft's
  `lesson` order, as `Move Up/Down` does); let go in another Section and it
  moves there, at the line, its goals with it (WRITES the Draft's `lesson`
  section and order, then reads the Draft back: if the Lesson the line was
  before has left that Section, it lands at the end); let go on the canvas
  and an unplaced Lesson is placed there. A no-op drop or Escape writes
  nothing.
  `Place all`, `Add Section` and the Section colour button live here. Placing WRITES the layout. A Section
  header's right-click menu has `Add Lesson` (named in a dialog; it goes at
  the end of the Section, WRITES the Draft's `lesson`, and is listed ready to
  drag), `Rename Section`, `Add Section Before/After`
  and `Move Up/Down`; double-clicking its title renames it too (Enter saves,
  Escape cancels). These WRITE the Draft's `section`. Clicking a Section's
  header or its chevron folds it, hiding its Lessons and goals; the same menu's
  `Fold All` and `Unfold All` (and the palette's `Fold all Sections` /
  `Unfold all Sections`) do every Section. Folding WRITES nothing: it is kept
  in this browser's localStorage under `planning-diagram:<courseId>:tray-folded`.
  Each Section header shows its placed/total count; the tray's title has no
  count and there is no empty-state line.
- **Goal boxes** — coloured by their Lesson's Section, or grey and labelled
  "No Lesson". Double-click to edit the title (Enter saves, Escape
  cancels); right-click for priority and delete (there is no Move to
  Section: a goal's Section is its Lesson's). A box shows its goal's
  description under the title and grows to fit it; `Edit Description` in
  the right-click menu (on a box or a tray goal) edits it in place
  (⌘/Ctrl+Enter or clicking away saves, Escape cancels). These WRITE
  `learning_goal`. The palette's `Hide descriptions` / `Show descriptions`
  WRITES nothing: it is kept in localStorage under
  `planning-diagram:<courseId>:descriptions-hidden`.
- **Lesson boxes** — a Draft Lesson (ghost or real) drawn as a box in its
  Section's colour, always behind goal boxes and arrows, with its Lesson's
  priority as a filled pill in the app's P1/P2/P3 colours: its most
  important goal's priority, following its goals live, or its own
  `lesson.priority` when it holds none. The palette's
  `Add missing Lessons (N)` places every Lesson with no box near its
  Section's goals. Double-click a box, or `Rename` in its right-click menu,
  to edit the Lesson's title (Enter or clicking away saves, Escape cancels):
  WRITES the Draft's `lesson`. A box's position and size are in the layout.
  An archived Lesson's box turns red ("Lesson deleted"); the palette's
  `Remove deleted Lessons from diagram (N)` takes it off. A box takes a
  Lesson renamed elsewhere without asking. Dropping a goal box (or making
  or pasting one) with its centre inside a Lesson box puts the goal in that
  Lesson; dropped outside every box it has no Lesson. These WRITE
  `learning_goal.lesson_id`; a drop that changes nothing writes nothing. A
  centre inside two boxes keeps the old Lesson, and so does a goal whose
  Lesson has no box. A goal box is never a child shape of a Lesson box; a
  goal in a Lesson with a box has its position relative to the box, so
  dragging a Lesson box moves only the box and writes its position and its
  goals' (resizing it moves nothing; alt-drag makes a new Lesson, same title and
  Section, with a box of its own and none of the goals). Making, placing, moving or resizing a Lesson box puts a goal whose centre it alone now covers in that Lesson,
  and a goal of its Lesson the box leaves behind leaves it, staying where it
  is. A goal moved to
  another Lesson elsewhere (`cvm learning-goal set-lesson`) is drawn inside
  the new box at its relative spot, clamped into it. Undo moves a box back
  but leaves its Lesson. Nothing snaps. A box
  lists its Lesson's live Videos by full title, in title order, at its
  bottom, under its goals, with an `Add Video` pill (also `Add Video` in its
  right-click menu): a dialog names the Video (prefilled like the course
  view's, e.g. `Problem`, `Solution`) and it WRITES a `video` row in that
  Lesson through `/api/lessons/:lessonId/add-video`. A title the Lesson
  already has is refused with a toast and the dialog stays open. A box
  never grows or resizes itself (personal-wiki#1258): not for its title, its
  Videos or its goals. What doesn't fit is clipped at its edge. A goal of its
  Lesson that has to be drawn back inside it (joined elsewhere, or its box
  grew taller at the edge) overlaps another goal if there's no free spot.
  A box made by "Add missing Lessons", or placed from the tray, starts big
  enough for its Lesson's goals and Videos.
  `Remove from Diagram` in its right-click menu takes the Lesson box off and
  its goals out of the Lesson: their boxes stay where they are, grey and
  labelled "No Lesson", and the Lesson is listed in the tray again (Ctrl+Z
  puts the box back and its goals in it). It WRITES the layout and
  `learning_goal.lesson_id`. Deleting a Lesson box any other way always asks
  first: `Delete` in its menu, the Delete or Backspace key or the toolbar's
  trash on a selection (alone or with goals), Ctrl+X, or the eraser. The
  dialog has `Remove from Diagram` (the same as the menu item) as the primary
  button and a red `Delete Lesson`, which archives the Draft's `lesson` (the
  course editor's `delete-lesson`) and frees its goals the same way. While
  the Lesson has Videos, `Delete Lesson` is disabled and the dialog says why.
  Goals selected with the box are asked about next, in the goal dialog.
  The box's menu has `Move Up` and `Move Down` (swap with its neighbour in
  its Section; left out at either end, as tldraw does with a disabled item)
  and a `Move to Section` submenu of the other Sections by full title (to
  the end of that Section). Both WRITE the Draft's `lesson` (order, and
  `section_id` for a move); the box and its goals take the new Section's
  colour, and the Order Violations update at once.
- **Priority on a selection** — right-click any mix of goal and Lesson
  boxes: `Priority` (P1, P2, P3) sets it on every one of them, checked when
  they all share one. A goal's WRITES `learning_goal.priority`, a goal-less
  Lesson's the Draft's `lesson.priority`. A Lesson box with goals is left
  out (its goals set its priority), so it alone offers no `Priority`. Undo
  puts back the goals' priorities only.
- **Planning Flags** — a goal whose prerequisite is in a later Lesson of its
  Section shows an amber "Lesson order" pill, and its arrow an amber glow; a
  prerequisite in a later Section's Lesson shows a fuchsia "Section order"
  pill and glow. A goal or prerequisite with no Lesson raises neither. The
  Planning Diagram never reads or writes a Lesson's stored dependencies.
- **Ambiguity Flags** — a red "In two Lessons" pill on a goal box whose
  centre is inside two Lesson boxes, and red outlines on overlapping Lesson
  boxes. Both clear as boxes move. `cvm course validate` prints the same
  flags from the saved layout.
- **Arrows** — an arrow from one goal box to another WRITES a
  `learning_goal_dependency` row (start = prerequisite, end = dependent).
  Deleting the arrow deletes the row. A loop or a self-arrow is refused with a
  toast and writes nothing.
- **Drift** — goals and dependencies changed elsewhere (the `cvm` CLI) show
  when the window regains focus, as marks on the canvas (a dashed ghost
  arrow, a red invalid arrow) and fixes in the palette (Ctrl/Cmd+K on the
  canvas). The header shows only the Course and the title. The canvas never
  rearranges itself.
- **Persistence** — the layout saves on a 400 ms debounce and on page hide,
  at its Rev. A reload shows the same canvas.
- **"Save this browser's diagram to the database"** — offered in the palette
  only (no header button) while the browser still holds the diagram's old
  localStorage keys, `planning-diagram:<courseId>:store` and `…:canvas`. It
  opens a dialog listing what saving would add, remove and skip, by goal
  title. Cancel writes nothing; `Save to the database` WRITES the
  dependencies (and the layout, if the browser has one) and clears the keys.

## How to get to it (user POV)

The Course View's `Actions` menu, then `Open Planning Diagram`. The sidebar's
right-click menu on a Course has the same item. The route is
`/courses/:courseId/planning`. It works on the full and the planning
profile.

## Driving it with agent-browser

Seed a synthetic Course and goals first, so nothing real is on screen:

```bash
# AB="$V ab <run>" from the skill's launch step — this run's own browser and server.
C=$($V tiny-course <run> | tail -1)
# main has no Draft: edit the Tiny Course's `draft` Branch, on every call.
$V cvm <run> --branch draft course get $C      # the Section id
$V cvm <run> --branch draft section tree <sectionId>  # a Lesson id
$V cvm <run> --branch draft learning-goal create --course $C --lesson <lessonId> --title "Read a synthetic type"
$V cvm <run> --branch draft learning-goal create --course $C --title "Write a synthetic generic"   # no Lesson
$V guard <run> baseline
```

Open it the way Matt does, on that Branch (main's diagram is read-only), then
place two goals:

```bash
$AB open "/courses/$C?branch=draft"
$AB find role button click --name "Actions"
$AB find role menuitem click --name "Open Planning Diagram"
$AB snapshot -i -c          # the tray lists button "<title> P2" per goal
$AB click @eN               # places that goal in view
```

Boxes, arrows and box drags are canvas gestures: drive them with
`$AB mouse move/down/up` at screen coordinates read off a screenshot, and
**sleep about 300 ms between steps** (tldraw batches pointer moves per
frame, so a fast drag is read as a click). To draw an arrow, click empty
canvas, press `a`, then press on the prerequisite box, move in a few paced
steps and release on the dependent box. Make the first move a small one that
stays inside the prerequisite box, as a hand does: that is the move on which
tldraw creates the arrow, with its end still on the start box.

```bash
$AB press a
$AB mouse move 1050 470; sleep 0.3; $AB mouse down; sleep 0.3
$AB mouse move 1058 476; sleep 0.3
$AB mouse move 950 400;  sleep 0.3
$AB mouse move 700 220;  sleep 0.3; $AB mouse up
$V sql <run> 'select prerequisite_id, dependent_id from "course-video-manager_learning_goal_dependency"'
```

The new arrow is selected afterwards: `$AB press Delete` removes it, and its
row.

**Drift on focus:** change the graph with `$V cvm <run> learning-goal depend
--on <prerequisiteId> <dependentId>`, then open a second tab and switch back
(`$AB tab new`, `$AB tab`, `$AB tab <first tab id>`). A dashed ghost arrow
offers `Add arrow`.

**The import dialog:** write an old-format value into localStorage with
`$AB eval`, using this Course's goal ids, then reload:

```js
localStorage.setItem(
  `planning-diagram:${courseId}:store`,
  JSON.stringify({
    sections: [],
    goals: [/* {id, lessonId, sectionId, title, priority} */],
    dependencies: [/* {prerequisiteId, dependentId} */],
  })
);
```

Click the canvas, press Ctrl+K: `option "Save this browser's diagram to the
database"` is in the palette.

What proves it works:

- a drawn arrow's row is in `learning_goal_dependency` at once, and gone once
  the arrow is deleted;
- after `$AB reload`, boxes sit where you left them and a renamed title holds;
  the `planning_diagram` Rev doesn't move on a plain reload;
- the import dialog lists the diff by title, Cancel leaves the rows alone and
  keeps offering it, and Save swaps the rows, clears the
  `planning-diagram:` localStorage keys and hides the action;
- a renamed Section's new title is in `section` and holds after a reload;
- a Lesson added from a Section header's menu is a `lesson` row at the end
  of that Section, and dragging it from the tray leaves its box with its
  goals inside after a reload;
- a goal dropped into a Lesson box has that `lesson_id`, and `cvm course
graph` shows it, after a reload too;
- Priority on two goal-less Lesson boxes and two goal boxes leaves all four
  rows at that priority, and their pills show it after a reload; a Lesson
  box with goals keeps its `lesson.priority` row and shows its most
  important goal's;
- a Video added from a Lesson box is a `video` row with that `lesson_id`,
  listed in the box at once and after a reload;
- a Lesson deleted from its box is `archived` in `lesson`, its goals'
  `lesson_id` is null, and their boxes are where they were after a reload;
- after `learning-goal set-lesson` moves a placed goal to another placed
  Lesson, a refocus draws its box inside the new Lesson's box, with no flag;
- dragging a Lesson box writes its `diagram_layout` row and its goals'
  rows (still relative x/y), the goals don't move, and a reload shows them
  where they were;
- the Ledger shows the server writing only `learning_goal` (renames, Lessons),
  `learning_goal_dependency`, `planning_diagram`, `section` (Section
  edits), `lesson` (Lesson adds, renames, priorities and deletes) and `video` (Add
  Video).

## Gotchas

- **The first load of a fresh run is slow to hydrate.** Until React hydrates,
  `Actions` doesn't open and clicks do nothing. Wait, or reload, before you
  conclude a menu is broken.
- Placing goals one after another drops them at the same spot, stacked. Drag
  the top box away before drawing between them.
- `find role button --name` needs the full accessible name; tray buttons end
  in their priority (`"Read a synthetic type P2"`). Clicking by `@ref` is
  easier.
- `$AB dblclick <selector>` doesn't reach tldraw. To double-click a box,
  move the mouse onto it and send `mouse down`, `mouse up`, `mouse down`,
  `mouse up` back to back, with no sleeps.
- The canvas has no `data-testid` and no `window.editor`: read results from
  the tray, screenshots and `$V sql`, not from the editor.
