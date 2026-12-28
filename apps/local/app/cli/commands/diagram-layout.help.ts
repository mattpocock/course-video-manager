export const DIAGRAM_LAYOUT_HELP = `cvm diagram-layout — a Course's Planning Diagram Layout: where each box sits.

WHAT IS THE DIAGRAM LAYOUT
  The Diagram Layout is everything the Planning Diagram keeps outside
  Commits, belonging to the Course rather than a Draft: each Learning Goal's
  and Lesson's box (x, y, w and h), each Section's colour, the bend of each
  hand-bent goal arrow, and the notes and drawings. This command reads it
  and moves boxes and colours; it doesn't edit notes, drawings or bends.
  There is one row per box, keyed by the Course, its kind (goal, lesson or
  section) and the Lineage of the goal, Lesson or Section it draws; a bend
  is keyed by the Lineages of the two goals its arrow joins. A Lineage is
  what a row keeps across Commits and Reverts, so a goal restored by
  'commit revert' is drawn where it last was.

  A goal's box sits inside the box of its Lesson, and its x and y are
  relative to that box. Dragging a Lesson box on the canvas moves only the
  box, so it resaves its goals' positions as well as its own. Moved to another
  Lesson (by 'learning-goal set-lesson', say), a goal keeps its spot relative
  to the new Lesson's box, pulled inside it if it would fall out.

  The canvas draws a goal or Lesson box only where the shown Draft has a goal
  or Lesson of that Lineage. A position whose Lineage the Draft no longer
  has draws nothing, and comes back into use if that Lineage returns.

  Moving a box saves only that box's position. There is no Rev: the last
  write wins, from the canvas or from here. The canvas picks up a change
  made here when the page next reloads its data.

ADDRESSING
  Name the box by --course, --kind and either the row's id or its Lineage
  id ('learning-goal list' and 'lesson get' print both).

OUTPUT FIELDS
  kind        goal, lesson, section or bend.
  lineageId   the Lineage the row belongs to.
  x, y, w, h  goal and lesson only: the box's top-left corner and size, in
              canvas units. A goal whose Lesson has a box on the Planning
              Diagram is drawn inside that box, so its x and y are relative
              to the box's top-left corner; any other box's are the
              canvas's own.
  colour      section only: blue, violet, green, orange, pink, teal, yellow,
              sky, lime, slate, or null.
  dependentLineageId, look
              bend only: lineageId is the prerequisite goal's Lineage, this
              the dependent's; look is the arrow's kind (arc or elbow), bend
              and elbowMidPoint.
  updatedAt   when it was last saved.

VERBS
  list     A Course's whole Diagram Layout (NDJSON).
  get      One box's position.
  set      Move or resize a goal's or Lesson's box (a WRITE).
  colour   Set a Section's colour (a WRITE).`;

export const LIST_HELP = `List a Course's whole Diagram Layout, NDJSON, by kind then Lineage.

EXAMPLES
  cvm diagram-layout list <courseId>`;

export const GET_HELP = `Print one box's position, by the row's id or its Lineage id.

EXIT CODES
  2 when the Course has no goal, Lesson or Section of that id or Lineage, or
  when that box has no position (it isn't on the Planning Diagram).

EXAMPLES
  cvm diagram-layout get --course <courseId> --kind goal <goalId-or-lineageId>`;

export const SET_HELP = `Move or resize a goal's or a Lesson's box: a WRITE.

Saves that box's position and nothing else; the last write wins. --left
and --top (the box's x and y) are required. --width and --height (its w and
h) keep the box's current size when left out (a new box takes the
default size: goal 260x112, lesson 560x320). A negative number goes after
'=': --top=-40. The
position is created when the box had none, so this also puts a box on the
Planning Diagram.

EXAMPLES
  cvm diagram-layout set --course <courseId> --kind goal --left 120 --top=-40 <goalId>
  cvm diagram-layout set --course <courseId> --kind lesson --left 0 --top 0 --width 600 --height 400 <lineageId>`;

export const COLOUR_HELP = `Set a Section's colour on the Planning Diagram: a WRITE.

The colour is one of blue, violet, green, orange, pink, teal, yellow, sky,
lime or slate. It is kept by the Section's Lineage.

EXAMPLES
  cvm diagram-layout colour --course <courseId> --colour teal <sectionId>`;
