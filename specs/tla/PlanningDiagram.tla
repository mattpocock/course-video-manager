--------------------------- MODULE PlanningDiagram ---------------------------
(***************************************************************************)
(* Learning Goal membership in Lessons on the Planning Diagram.            *)
(*                                                                         *)
(* tldraw is a black box, modelled at the gesture level: each gesture is   *)
(* one step with tldraw's documented effect (translating a parent moves    *)
(* its children; duplicateShapes copies descendants). Our side-effect      *)
(* handlers run after it as two system steps: Drop (membership, the        *)
(* lessonOnDrop rule) then Contain (the canvas: parents, strays, flags).   *)
(* Boxes sit on a tiny grid; a goal box is the cell its centre is in.      *)
(*                                                                         *)
(* Not modelled: pointer events, the frames of a drag, selection, the      *)
(* camera, rendering, store diffs, real coordinates, undo and redo,        *)
(* Sections and colours, the Lesson box's automatic grow (lesson-box-      *)
(* upkeep), and set-lesson writes from the CLI or course editor.           *)
(***************************************************************************)
EXTENDS Integers, FiniteSets, TLC

CONSTANTS
    Goals, Lessons,  \* ids a goal or a Lesson can take
    None,            \* no Lesson; as a tldraw parent, the page
    NoBox,           \* a Lesson in the tray, with no box on the canvas
    Width, Height,   \* the grid
    Parenting,       \* "children": a goal box is a tldraw child of its
                     \* Lesson's box (origin/main). "flat": never a child.
    Behaviour        \* "today": origin/main's handlers.
                     \* "target": #3082, #3083 and #3084.

ASSUME Parenting \in {"children", "flat"} /\ Behaviour \in {"today", "target"}

VARIABLES
    goals, pos,      \* the goals on the canvas, and the cell of each box
    lessonOf,        \* PlanningGoal.lessonId: the store, which is the truth
    parent,          \* the goal box's tldraw parent (always None when flat)
    lessons, box,    \* the Lessons, and each one's box or NoBox
    phase,           \* "idle" (settled), "gestured", "dropped"
    dropped,         \* goals our handlers saw created or moved
    reboxed,         \* Lessons whose box the gesture created, moved or resized
    shown,           \* the Ambiguity Flags on screen
    last             \* history: the last gesture, for the invariants

vars == <<goals, pos, lessonOf, parent, lessons, box, phase, dropped,
          reboxed, shown, last>>

Target == Behaviour = "target"
Children == Parenting = "children"

Cells == (1..Width) \X (1..Height)
Rects == {r \in [x1 : 1..Width, x2 : 1..Width, y1 : 1..Height, y2 : 1..Height] :
            r.x1 <= r.x2 /\ r.y1 <= r.y2}
Offsets == (-(Width - 1)..(Width - 1)) \X (-(Height - 1)..(Height - 1))
Max(a, b) == IF a > b THEN a ELSE b
Min(a, b) == IF a < b THEN a ELSE b
Shift(c, d) == <<c[1] + d[1], c[2] + d[2]>>
ShiftRect(r, d) == [x1 |-> r.x1 + d[1], x2 |-> r.x2 + d[1],
                    y1 |-> r.y1 + d[2], y2 |-> r.y2 + d[2]]
Clamp(c, r) == <<Max(r.x1, Min(r.x2, c[1])), Max(r.y1, Min(r.y2, c[2]))>>
Inside(c, r) == r # NoBox /\ r.x1 <= c[1] /\ c[1] <= r.x2
                          /\ r.y1 <= c[2] /\ c[2] <= r.y2
Overlap(r, s) == r.x1 <= s.x2 /\ s.x1 <= r.x2 /\ r.y1 <= s.y2 /\ s.y1 <= r.y2

Boxed == {l \in lessons : box[l] # NoBox}
Covering(c) == {l \in Boxed : Inside(c, box[l])}
Under(r) == {g \in goals : Inside(pos[g], r)}
MembersOf(l) == {g \in goals : lessonOf[g] = l}

(* flags.ts lessonOnDrop: one box takes the goal; two or more keep its     *)
(* Lesson; none clears it, unless its Lesson has no box to leave.          *)
LessonOnDrop(c, current) ==
    LET C == Covering(c) IN
    IF Cardinality(C) >= 2 THEN current
    ELSE IF C # {} THEN CHOOSE l \in C : TRUE
    ELSE IF current \in Boxed THEN None
    ELSE current

(* The Ambiguity Flags: goal-in-two-lessons and overlapping-lessons. *)
AmbiguitiesAt(p) ==
    [twoLessons  |-> {g \in goals : Cardinality(Covering(p[g])) >= 2},
     overlapping |-> {q \in SUBSET Boxed :
                        Cardinality(q) = 2 /\
                        \A l, m \in q : Overlap(box[l], box[m])}]

NoGesture == [kind |-> "none", lesson |-> None, offset |-> <<0, 0>>,
              before |-> <<>>, goals |-> {}, members |-> {}]

(* A gesture: tldraw's effect has happened; our handlers have not run. *)
Begin(rec, drop, rebox) ==
    /\ last' = rec
    /\ phase' = "gestured"
    /\ dropped' = drop
    /\ reboxed' = IF Target THEN rebox ELSE {}
    /\ UNCHANGED shown

Idle == phase = "idle"

-----------------------------------------------------------------------------
(* Gestures *)

CreateGoal(g, c) ==
    /\ Idle /\ g \notin goals
    /\ goals' = goals \cup {g}
    /\ pos' = pos @@ (g :> c)
    /\ lessonOf' = lessonOf @@ (g :> None)
    /\ parent' = parent @@ (g :> None)
    /\ UNCHANGED <<lessons, box>>
    /\ Begin([NoGesture EXCEPT !.kind = "createGoal"], {g}, {})

(* A goal made elsewhere in Lesson l, shown quietly (placeMissingGoals),   *)
(* outside every box when l has none.                                      *)
GoalArrives(g, l, c) ==
    /\ Idle /\ g \notin goals /\ l \in lessons
    /\ box[l] = NoBox => Covering(c) = {}
    /\ goals' = goals \cup {g}
    /\ pos' = pos @@ (g :> c)
    /\ lessonOf' = lessonOf @@ (g :> l)
    /\ parent' = parent @@ (g :> None)
    /\ UNCHANGED <<lessons, box>>
    /\ Begin([NoGesture EXCEPT !.kind = "goalArrives"], {}, {})

MoveGoal(g, c) ==
    /\ Idle /\ g \in goals /\ c # pos[g]
    /\ pos' = [pos EXCEPT ![g] = c]
    /\ UNCHANGED <<goals, lessonOf, parent, lessons, box>>
    /\ Begin([NoGesture EXCEPT !.kind = "moveGoal"], {g}, {})

DeleteGoal(g) ==
    /\ Idle /\ g \in goals
    /\ goals' = goals \ {g}
    /\ pos' = [x \in goals' |-> pos[x]]
    /\ lessonOf' = [x \in goals' |-> lessonOf[x]]
    /\ parent' = [x \in goals' |-> parent[x]]
    /\ UNCHANGED <<lessons, box>>
    /\ Begin([NoGesture EXCEPT !.kind = "deleteGoal"], {}, {})

(* A Lesson made on the canvas (the tray's drag or right-click "Add Lesson *)
(* here") with box r, or in the tray with no box.                          *)
CreateLesson(l, r) ==
    /\ Idle /\ l \notin lessons
    /\ lessons' = lessons \cup {l}
    /\ box' = box @@ (l :> r)
    /\ UNCHANGED <<goals, pos, lessonOf, parent>>
    /\ Begin([NoGesture EXCEPT !.kind = "createLesson"], {},
             IF r = NoBox THEN {} ELSE {l})

PlaceLesson(l, r) ==
    /\ Idle /\ l \in lessons /\ box[l] = NoBox
    /\ box' = [box EXCEPT ![l] = r]
    /\ UNCHANGED <<goals, pos, lessonOf, parent, lessons>>
    /\ Begin([NoGesture EXCEPT !.kind = "placeLesson"], {}, {l})

(* tldraw's Translating moves the box and, when parented, every child.     *)
(* Target: the goals the old box covered are reconsidered too, so a goal   *)
(* that was in two boxes and is now in one joins it.                       *)
MoveLesson(l, d) ==
    /\ Idle /\ l \in Boxed /\ d # <<0, 0>>
    /\ ShiftRect(box[l], d) \in Rects
    /\ \A g \in goals : Children /\ parent[g] = l => Shift(pos[g], d) \in Cells
    /\ box' = [box EXCEPT ![l] = ShiftRect(box[l], d)]
    /\ pos' = [g \in goals |-> IF Children /\ parent[g] = l
                               THEN Shift(pos[g], d) ELSE pos[g]]
    /\ UNCHANGED <<goals, lessonOf, parent, lessons>>
    /\ Begin([NoGesture EXCEPT !.kind = "moveLesson", !.lesson = l,
              !.offset = d, !.before = pos, !.members = MembersOf(l)],
             IF Target THEN Under(box[l]) ELSE {}, {l})

(* From any handle. Children keep their page position (keepGoalsStill     *)
(* covers the top-left corner).                                            *)
ResizeLesson(l, r) ==
    /\ Idle /\ l \in Boxed /\ r # box[l]
    /\ box' = [box EXCEPT ![l] = r]
    /\ UNCHANGED <<goals, pos, lessonOf, parent, lessons>>
    /\ Begin([NoGesture EXCEPT !.kind = "resizeLesson", !.lesson = l,
              !.members = MembersOf(l)],
             IF Target THEN Under(box[l]) ELSE {}, {l})

(* Alt-drag: a new Lesson n with a copy of l's box, offset by d.           *)
(* Today (children): duplicateShapes copies every child too, and the       *)
(* before-create handler makes each copy a new goal of no Lesson (#3083).  *)
(* A copy needs a free goal id, so the model skips a duplicate that has    *)
(* none. Target (children): our wrapper first moves l's children to the    *)
(* page, quietly, so tldraw copies the box alone; Contain puts them back.  *)
DuplicateLesson(l, d, n) ==
    /\ Idle /\ l \in Boxed /\ n \notin lessons
    /\ ShiftRect(box[l], d) \in Rects
    /\ lessons' = lessons \cup {n}
    /\ box' = box @@ (n :> ShiftRect(box[l], d))
    /\ LET kids == IF Children /\ ~Target
                   THEN {g \in goals : parent[g] = l} ELSE {}
       IN \E copy \in [kids -> Goals \ goals] :
            /\ \A a, b \in kids : a # b => copy[a] # copy[b]
            /\ \A k \in kids : Shift(pos[k], d) \in Cells
            /\ goals' = goals \cup {copy[k] : k \in kids}
            /\ pos' = [g \in goals' |->
                         IF g \in goals THEN pos[g]
                         ELSE Shift(pos[CHOOSE k \in kids : copy[k] = g], d)]
            /\ lessonOf' = [g \in goals' |->
                              IF g \in goals THEN lessonOf[g] ELSE None]
            /\ parent' = [g \in goals' |->
                            IF g \notin goals THEN n
                            ELSE IF Children /\ Target /\ parent[g] = l
                                 THEN None ELSE parent[g]]
            /\ Begin([NoGesture EXCEPT !.kind = "duplicateLesson",
                      !.lesson = n, !.goals = goals],
                     {copy[k] : k \in kids}, {n})

(* store.deleteLesson clears its goals' Lesson; letGoOfGoals moves its     *)
(* children to the page. Target: every goal its box covered is            *)
(* reconsidered, since one may now sit in a single other box.              *)
DeleteLesson(l) ==
    /\ Idle /\ l \in lessons
    /\ lessons' = lessons \ {l}
    /\ box' = [m \in lessons' |-> box[m]]
    /\ lessonOf' = [g \in goals |-> IF lessonOf[g] = l THEN None ELSE lessonOf[g]]
    /\ parent' = [g \in goals |-> IF parent[g] = l THEN None ELSE parent[g]]
    /\ UNCHANGED <<goals, pos>>
    /\ Begin([NoGesture EXCEPT !.kind = "deleteLesson"],
             IF Target THEN MembersOf(l) \cup Under(box[l]) ELSE {}, {})

-----------------------------------------------------------------------------
(* Our handlers, on the next frame after the gesture *)

(* Target (children) first counter-moves the children a Lesson drag       *)
(* carried (keepGoalsStill). Then each dropped goal, and each goal a       *)
(* reboxed Lesson now covers, or a moved or resized one left behind, takes *)
(* lessonOnDrop. A goal left behind no longer counts as in that Lesson, so *)
(* it never snaps back. A placed Lesson's own goals are pulled in instead. *)
Drop ==
    /\ phase = "gestured"
    /\ LET p == [g \in goals |->
                   IF Children /\ Target /\ last.kind = "moveLesson"
                      /\ parent[g] = last.lesson
                   THEN Shift(pos[g], <<-last.offset[1], -last.offset[2]>>)
                   ELSE pos[g]]
           holds(g, l) == IF Children THEN parent[g] = l ELSE lessonOf[g] = l
           moved == IF last.kind \in {"moveLesson", "resizeLesson"}
                    THEN reboxed ELSE {}
           left == {g \in goals : \E l \in moved :
                      holds(g, l) /\ ~Inside(p[g], box[l])}
           covered == {g \in goals : \E l \in reboxed : Inside(p[g], box[l])}
           again == dropped \cup left \cup covered
       IN /\ pos' = p
          /\ lessonOf' = [g \in goals |->
                IF g \in again
                THEN LessonOnDrop(p[g], IF g \in left THEN None ELSE lessonOf[g])
                ELSE lessonOf[g]]
    /\ phase' = "dropped" /\ dropped' = {} /\ reboxed' = {}
    /\ UNCHANGED <<goals, parent, lessons, box, shown, last>>

(* containGoals: a goal of a boxed Lesson is drawn inside that box         *)
(* (clamped, or laid out as a stray: both are a clamp here) and, when      *)
(* parented, is its child; any other goal is a child of the page. These    *)
(* moves are quiet, so they drop nothing. The flags are recomputed.        *)
Contain ==
    /\ phase = "dropped"
    /\ LET p == [g \in goals |->
                   IF lessonOf[g] \in Boxed /\ ~Inside(pos[g], box[lessonOf[g]])
                   THEN Clamp(pos[g], box[lessonOf[g]]) ELSE pos[g]]
       IN /\ pos' = p
          /\ shown' = AmbiguitiesAt(p)
    /\ parent' = [g \in goals |->
                    IF Children /\ lessonOf[g] \in Boxed THEN lessonOf[g] ELSE None]
    /\ phase' = "idle"
    /\ UNCHANGED <<goals, lessonOf, lessons, box, dropped, reboxed, last>>

-----------------------------------------------------------------------------
Init ==
    /\ goals = {} /\ pos = <<>> /\ lessonOf = <<>> /\ parent = <<>>
    /\ lessons = {} /\ box = <<>>
    /\ phase = "idle" /\ dropped = {} /\ reboxed = {}
    /\ shown = [twoLessons |-> {}, overlapping |-> {}]
    /\ last = NoGesture

Next ==
    \/ \E g \in Goals, c \in Cells : CreateGoal(g, c) \/ MoveGoal(g, c)
    \/ \E g \in Goals, l \in Lessons, c \in Cells : GoalArrives(g, l, c)
    \/ \E g \in Goals : DeleteGoal(g)
    \/ \E l \in Lessons, r \in Rects \cup {NoBox} : CreateLesson(l, r)
    \/ \E l \in Lessons, r \in Rects : PlaceLesson(l, r) \/ ResizeLesson(l, r)
    \/ \E l \in Lessons, d \in Offsets : MoveLesson(l, d)
    \/ \E l, n \in Lessons, d \in Offsets : DuplicateLesson(l, d, n)
    \/ \E l \in Lessons : DeleteLesson(l)
    \/ Drop
    \/ Contain

Spec == Init /\ [][Next]_vars /\ WF_vars(Drop) /\ WF_vars(Contain)

-----------------------------------------------------------------------------
(* Invariants, each about a settled canvas unless it says otherwise *)

TypeOK ==
    /\ goals \subseteq Goals /\ lessons \subseteq Lessons
    /\ pos \in [goals -> Cells]
    /\ lessonOf \in [goals -> Lessons \cup {None}]
    /\ parent \in [goals -> Lessons \cup {None}]
    /\ box \in [lessons -> Rects \cup {NoBox}]
    /\ phase \in {"idle", "gestured", "dropped"}

(* A goal is in at most one Lesson: always one that exists, and once       *)
(* settled the canvas (its tldraw parent) names the same one.             *)
OneLesson ==
    \A g \in goals :
        /\ lessonOf[g] \in lessons \cup {None}
        /\ Idle /\ Children =>
             parent[g] = IF lessonOf[g] \in Boxed THEN lessonOf[g] ELSE None

(* Membership equals what is inside each box: lessonOnDrop would change    *)
(* nothing, and a goal of a boxed Lesson is drawn inside that box.         *)
MembershipMatchesBoxes ==
    Idle => \A g \in goals :
        /\ lessonOf[g] = LessonOnDrop(pos[g], lessonOf[g])
        /\ lessonOf[g] \in Boxed => Inside(pos[g], box[lessonOf[g]])

(* Dragging a Lesson moves only the Lesson (#3084). *)
DragMovesOnlyLesson ==
    Idle /\ last.kind = "moveLesson" => pos = last.before

(* A duplicated Lesson starts empty: alt-drag makes no goal (#3083). *)
DuplicateStartsEmpty ==
    Idle /\ last.kind = "duplicateLesson" => goals = last.goals

(* A goal a moved or resized Lesson box leaves behind leaves the Lesson. *)
LeftBehindLeave ==
    Idle /\ last.kind \in {"moveLesson", "resizeLesson"} =>
        \A g \in last.members \cap goals :
            ~Inside(pos[g], box[last.lesson]) => lessonOf[g] # last.lesson

(* Each Ambiguity Flag shows exactly when its ambiguity exists. *)
FlagsTruthful == Idle => shown = AmbiguitiesAt(pos)

(* Liveness: once Matt stops acting, membership ends up matching the boxes. *)
Settles == ~Idle ~> (Idle /\ MembershipMatchesBoxes)
=============================================================================
