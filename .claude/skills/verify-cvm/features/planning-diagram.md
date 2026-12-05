# Planning Diagram

A Course's one tldraw canvas of its Learning Goals. Arrows between two goal
boxes are its Learning Goal Dependencies, and editing a box edits the goal
itself. The layout (box positions, notes, drawings, free arrows, Section
colours) is saved per Course in `planning_diagram`.

## Sub-features

- **Unplaced goals tray** — every goal with no box. Clicking one places it in
  view. `Place all`, `New learning goal in this Section`, `Add Section` and
  the Section colour button live here. Placing WRITES the layout.
- **Goal boxes** — double-click to edit the title (Enter saves, Escape
  cancels); right-click for priority and delete. These WRITE
  `learning_goal`.
- **Arrows** — an arrow from one goal box to another WRITES a
  `learning_goal_dependency` row (start = prerequisite, end = dependent).
  Deleting the arrow deletes the row. A loop or a self-arrow is refused with a
  toast and writes nothing.
- **Drift** — goals and dependencies changed elsewhere (the `cvm` CLI) show
  when the window regains focus, as header chips (`unplaced`,
  `missing arrows`, `invalid`, `renamed`) and fixes in the palette
  (Ctrl/Cmd+K on the canvas). The canvas never rearranges itself.
- **Persistence** — the layout saves on a 400 ms debounce and on page hide,
  at its Rev. A reload shows the same canvas.
- **"Save this browser's diagram to the database"** — offered (header button
  and palette) only while the browser still holds the diagram's old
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
$V cvm <run> course get $C            # read the Section id
$V cvm <run> learning-goal create --section <sectionId> --title "Read a synthetic type"
$V cvm <run> learning-goal create --section <sectionId> --title "Write a synthetic generic"
$V guard <run> baseline
```

Open it the way Matt does, then place two goals:

```bash
$AB open "/courses/$C"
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
steps and release on the dependent box:

```bash
$AB press a
$AB mouse move 1050 470; sleep 0.3; $AB mouse down; sleep 0.3
$AB mouse move 950 400;  sleep 0.3
$AB mouse move 700 220;  sleep 0.3; $AB mouse up
$V sql <run> 'select prerequisite_id, dependent_id from "course-video-manager_learning_goal_dependency"'
```

The new arrow is selected afterwards: `$AB press Delete` removes it, and its
row.

**Drift on focus:** change the graph with `$V cvm <run> learning-goal depend
--on <prerequisiteId> <dependentId>`, then open a second tab and switch back
(`$AB tab new`, `$AB tab`, `$AB tab <first tab id>`). The header reads
`1 missing arrows` and a dashed ghost arrow offers `Add arrow`.

**The import dialog:** write an old-format value into localStorage with
`$AB eval`, using this Course's goal ids, then reload:

```js
localStorage.setItem(
  `planning-diagram:${courseId}:store`,
  JSON.stringify({
    sections: [],
    goals: [/* {id, sectionId, title, priority} */],
    dependencies: [/* {prerequisiteId, dependentId} */],
  })
);
```

`button "Save this browser's diagram to the database"` appears in the header.

What proves it works:

- the header count (`3 goals · 1 dependency`) and the chips match the canvas;
- a drawn arrow's row is in `learning_goal_dependency` at once, and gone once
  the arrow is deleted;
- after `$AB reload`, boxes sit where you left them and a renamed title holds;
  the `planning_diagram` Rev doesn't move on a plain reload;
- the import dialog lists the diff by title, Cancel leaves the rows alone and
  keeps offering it, and Save swaps the rows, clears the
  `planning-diagram:` localStorage keys and hides the action;
- the Ledger shows the server writing only `learning_goal` (renames),
  `learning_goal_dependency` and `planning_diagram`.

## Gotchas

- **The first load of a fresh run is slow to hydrate.** Until React hydrates,
  `Actions` doesn't open and clicks do nothing. Wait, or reload, before you
  conclude a menu is broken.
- Placing goals one after another drops them at the same spot, stacked. Drag
  the top box away before drawing between them.
- `find role button --name` needs the full accessible name; tray buttons end
  in their priority (`"Read a synthetic type P2"`). Clicking by `@ref` is
  easier.
- The canvas has no `data-testid` and no `window.editor`: read results from
  the header, screenshots and `$V sql`, not from the editor.
