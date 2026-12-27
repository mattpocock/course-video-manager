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
(* Two switches. BoxDecides: a Lesson box's create, move or resize        *)
(* settles which goals it has (#3082, on in the code). Children: a goal    *)
(* box is a tldraw child of its Lesson's box, as on origin/main. The       *)
(* target has no tldraw parent/child relation (Matt, 2026-12-27), so the   *)
(* target models set Children FALSE. Each PlanningDiagram.today-*.cfg pins *)
(* one bug of origin/main, and the PR that fixes it deletes it; Children   *)
(* and parent go with the last of them.                                    *)
(*                                                                         *)
(* Not modelled: pointer events, the frames of a drag, selection, the      *)
(* camera, rendering, store diffs, real coordinates, undo and redo,        *)
(* Sections and colours, set-lesson writes from the CLI or course editor,  *)
(* and how an arrow is drawn (it is one gesture between two goal boxes).   *)
(*                                                                         *)
(* Learning Goal Dependencies are the goal arrows: <<p, d>> means p is a   *)
(* prerequisite of d. The store refuses one that would close a loop (a     *)
(* self-arrow included) and deleteGoal drops a goal's own; nothing else    *)
(* touches them. Today and the target agree on them.                       *)
(***************************************************************************)
EXTENDS Integers, FiniteSets, TLC

CONSTANTS
    Goals, Lessons,  \* ids a goal or a Lesson can take
    None,            \* no Lesson; as a tldraw parent, the page
    NoBox,           \* a Lesson in the tray, with no box on the canvas
    Width, Height,   \* the grid
    Arrows,          \* TRUE: Matt draws and removes goal arrows too
    BoxDecides,      \* TRUE: a Lesson box's own gestures settle membership
    Children         \* TRUE: goal boxes are tldraw children (origin/main)

ASSUME BoxDecides \in BOOLEAN /\ Children \in BOOLEAN

VARIABLES
    goals, pos,      \* the goals on the canvas, and the cell of each box
    lessonOf,        \* PlanningGoal.lessonId: the store, which is the truth
    parent,          \* the goal box's tldraw parent (always None in the target)
    lessons, box,    \* the Lessons, and each one's box or NoBox
    phase,           \* "idle" (settled), "gestured", "dropped"
    dropped,         \* goals our handlers saw created or moved
    reboxed,         \* Lessons whose box the gesture created, moved or resized
    shown,           \* the Ambiguity Flags on screen
    deps,            \* the Learning Goal Dependencies, in the store
    last             \* history: the last gesture, for the invariants

vars == <<goals, pos, lessonOf, parent, lessons, box, phase, dropped,
          reboxed, shown, deps, last>>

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

NoGesture == [kind |-> "none", lesson |-> None, deps |-> {},
              before |-> <<>>, goals |-> {}, members |-> {}]

(* A gesture: tldraw's effect has happened; our handlers have not run. *)
BeginWith(rec, drop, rebox) ==
    /\ last' = [rec EXCEPT !.deps = deps]
    /\ phase' = "gestured"
    /\ dropped' = drop
    /\ reboxed' = IF BoxDecides THEN rebox ELSE {}
    /\ UNCHANGED shown

Begin(rec, drop, rebox) == BeginWith(rec, drop, rebox) /\ UNCHANGED deps

(* The prerequisite closure, and the store's closesLoop. *)
RECURSIVE Closure(_)
Closure(R) ==
    LET S == R \cup {<<e[1][1], e[2][2]>> : e \in {f \in R \X R : f[1][2] = f[2][1]}}
    IN IF S = R THEN R ELSE Closure(S)
ClosesLoop(p, d) == p = d \/ <<d, p>> \in Closure(deps)
(* For PlanningDiagram.loops-sanity.cfg, which drops the store's refusal. *)
NoLoopCheck(p, d) == FALSE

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
    /\ deps' = {e \in deps : g \notin {e[1], e[2]}}
    /\ UNCHANGED <<lessons, box>>
    /\ BeginWith([NoGesture EXCEPT !.kind = "deleteGoal"], {}, {})

(* Draw an arrow from p to d: stored unless it would close a loop, which   *)
(* the store refuses (the arrow is deleted and a toast names the loop).    *)
(* Membership and the canvas are untouched, so nothing waits to settle.    *)
AddArrow(p, d) ==
    /\ Idle /\ Arrows /\ p \in goals /\ d \in goals /\ <<p, d>> \notin deps
    /\ deps' = IF ClosesLoop(p, d) THEN deps ELSE deps \cup {<<p, d>>}
    /\ last' = [NoGesture EXCEPT !.kind = "addArrow", !.deps = deps]
    /\ UNCHANGED <<goals, pos, lessonOf, parent, lessons, box, phase, dropped,
                   reboxed, shown>>

RemoveArrow(p, d) ==
    /\ Idle /\ Arrows /\ <<p, d>> \in deps
    /\ deps' = deps \ {<<p, d>>}
    /\ last' = [NoGesture EXCEPT !.kind = "removeArrow", !.deps = deps]
    /\ UNCHANGED <<goals, pos, lessonOf, parent, lessons, box, phase, dropped,
                   reboxed, shown>>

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

(* tldraw's Translating moves the box and, today, every child.             *)
(* BoxDecides: the goals the old box covered are reconsidered too, so a goal   *)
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
              !.before = pos, !.members = MembersOf(l)],
             IF BoxDecides THEN Under(box[l]) ELSE {}, {l})

(* From any handle. Goals keep their page position (today keepGoalsStill  *)
(* covers a child when the top-left corner moves).                         *)
ResizeLesson(l, r) ==
    /\ Idle /\ l \in Boxed /\ r # box[l]
    /\ box' = [box EXCEPT ![l] = r]
    /\ UNCHANGED <<goals, pos, lessonOf, parent, lessons>>
    /\ Begin([NoGesture EXCEPT !.kind = "resizeLesson", !.lesson = l,
              !.members = MembersOf(l)],
             IF BoxDecides THEN Under(box[l]) ELSE {}, {l})

(* Alt-drag: a new Lesson n with a copy of l's box, offset by d.           *)
(* Today: duplicateShapes copies every child too, and the before-create   *)
(* handler makes each copy a new goal of no Lesson (#3083). A copy needs a *)
(* free goal id, so the model skips a duplicate that has none. With no     *)
(* children, tldraw copies the box alone.                                  *)
DuplicateLesson(l, d, n) ==
    /\ Idle /\ l \in Boxed /\ n \notin lessons
    /\ ShiftRect(box[l], d) \in Rects
    /\ lessons' = lessons \cup {n}
    /\ box' = box @@ (n :> ShiftRect(box[l], d))
    /\ LET kids == {g \in goals : parent[g] = l}
       IN \E copy \in [kids -> Goals \ goals] :
            /\ \A a, b \in kids : a # b => copy[a] # copy[b]
            /\ \A k \in kids : Shift(pos[k], d) \in Cells
            /\ goals' = goals \cup {copy[k] : k \in kids}
            /\ pos' = [g \in goals' |->
                         IF g \in goals THEN pos[g]
                         ELSE Shift(pos[CHOOSE k \in kids : copy[k] = g], d)]
            /\ lessonOf' = [g \in goals' |->
                              IF g \in goals THEN lessonOf[g] ELSE None]
            /\ parent' = [g \in goals' |-> IF g \in goals THEN parent[g] ELSE n]
            /\ Begin([NoGesture EXCEPT !.kind = "duplicateLesson",
                      !.lesson = n, !.goals = goals],
                     {copy[k] : k \in kids}, {n})

(* store.deleteLesson clears its goals' Lesson, and the goals stay (today  *)
(* letGoOfGoals first moves the children to the page, or tldraw would     *)
(* delete them with their parent). BoxDecides: every goal its box covered *)
(* reconsidered, since one may now sit in a single other box.              *)
DeleteLesson(l) ==
    /\ Idle /\ l \in lessons
    /\ lessons' = lessons \ {l}
    /\ box' = [m \in lessons' |-> box[m]]
    /\ lessonOf' = [g \in goals |-> IF lessonOf[g] = l THEN None ELSE lessonOf[g]]
    /\ parent' = [g \in goals |-> IF parent[g] = l THEN None ELSE parent[g]]
    /\ UNCHANGED <<goals, pos>>
    /\ Begin([NoGesture EXCEPT !.kind = "deleteLesson", !.goals = goals],
             IF BoxDecides THEN MembersOf(l) \cup Under(box[l]) ELSE {}, {})

(* lesson-box-upkeep's fitAll: a settled Lesson box grows right and down  *)
(* to fit its own goals, heading and Videos (any growth, here). Like a     *)
(* resize, it reboxes its Lesson, so a goal it comes to cover joins it.    *)
AutoGrow(l, r) ==
    /\ Idle /\ l \in Boxed /\ r # box[l]
    /\ r.x1 = box[l].x1 /\ r.y1 = box[l].y1
    /\ r.x2 >= box[l].x2 /\ r.y2 >= box[l].y2
    /\ box' = [box EXCEPT ![l] = r]
    /\ UNCHANGED <<goals, pos, lessonOf, parent, lessons>>
    /\ Begin([NoGesture EXCEPT !.kind = "autoGrow", !.lesson = l], {}, {l})

-----------------------------------------------------------------------------
(* Our handlers, on the next frame after the gesture *)

(* Each dropped goal, and each goal a reboxed Lesson now covers, or a      *)
(* moved or resized one left behind, takes                                 *)
(* lessonOnDrop. A goal left behind no longer counts as in that Lesson, so *)
(* it never snaps back. A placed Lesson's own goals are pulled in instead. *)
Drop ==
    /\ phase = "gestured"
    /\ LET holds(g, l) == IF Children THEN parent[g] = l ELSE lessonOf[g] = l
           moved == IF last.kind \in {"moveLesson", "resizeLesson"}
                    THEN reboxed ELSE {}
           left == {g \in goals : \E l \in moved :
                      holds(g, l) /\ ~Inside(pos[g], box[l])}
           covered == {g \in goals : \E l \in reboxed : Inside(pos[g], box[l])}
           again == dropped \cup left \cup covered
       IN lessonOf' = [g \in goals |->
                IF g \in again
                THEN LessonOnDrop(pos[g], IF g \in left THEN None ELSE lessonOf[g])
                ELSE lessonOf[g]]
    /\ phase' = "dropped" /\ dropped' = {} /\ reboxed' = {}
    /\ UNCHANGED <<goals, pos, parent, lessons, box, shown, deps, last>>

(* containGoals: a goal of a boxed Lesson is drawn inside that box         *)
(* (clamped, or laid out as a stray: both are a clamp here) and, today, is *)
(* its child; any other goal is a child of the page. These                *)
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
    /\ UNCHANGED <<goals, lessonOf, lessons, box, dropped, reboxed, deps, last>>

-----------------------------------------------------------------------------
Init ==
    /\ goals = {} /\ pos = <<>> /\ lessonOf = <<>> /\ parent = <<>>
    /\ lessons = {} /\ box = <<>>
    /\ phase = "idle" /\ dropped = {} /\ reboxed = {}
    /\ shown = [twoLessons |-> {}, overlapping |-> {}]
    /\ deps = {}
    /\ last = NoGesture

Next ==
    \/ \E g \in Goals, c \in Cells : CreateGoal(g, c) \/ MoveGoal(g, c)
    \/ \E g \in Goals, l \in Lessons, c \in Cells : GoalArrives(g, l, c)
    \/ \E g \in Goals : DeleteGoal(g)
    \/ \E p, d \in Goals : AddArrow(p, d) \/ RemoveArrow(p, d)
    \/ \E l \in Lessons, r \in Rects \cup {NoBox} : CreateLesson(l, r)
    \/ \E l \in Lessons, r \in Rects : PlaceLesson(l, r) \/ ResizeLesson(l, r)
    \/ \E l \in Lessons, r \in Rects : AutoGrow(l, r)
    \/ \E l \in Lessons, d \in Offsets : MoveLesson(l, d)
    \/ \E l, n \in Lessons, d \in Offsets : DuplicateLesson(l, d, n)
    \/ \E l \in Lessons : DeleteLesson(l)
    \/ Drop
    \/ Contain

Spec == Init /\ [][Next]_vars /\ WF_vars(Drop) /\ WF_vars(Contain)

(* Ids are interchangeable, so a safety model may check one state per      *)
(* renaming of them. Not for liveness, where symmetry is unsound.          *)
Symmetry == Permutations(Goals) \cup Permutations(Lessons)

-----------------------------------------------------------------------------
(* Invariants, each about a settled canvas unless it says otherwise *)

TypeOK ==
    /\ goals \subseteq Goals /\ lessons \subseteq Lessons
    /\ pos \in [goals -> Cells]
    /\ lessonOf \in [goals -> Lessons \cup {None}]
    /\ parent \in [goals -> Lessons \cup {None}]
    /\ box \in [lessons -> Rects \cup {NoBox}]
    /\ phase \in {"idle", "gestured", "dropped"}
    /\ deps \subseteq Goals \X Goals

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

(* Deleting a Lesson keeps its goals and their arrows. *)
DeleteKeepsGoals ==
    Idle /\ last.kind = "deleteLesson" => goals = last.goals /\ deps = last.deps

(* The dependency graph never has a loop. *)
NoLoops == \A g \in goals : <<g, g>> \notin Closure(deps)

(* An arrow only joins goals that exist. *)
ArrowsJoinGoals == \A e \in deps : e[1] \in goals /\ e[2] \in goals

(* Only drawing, removing or a goal's deletion changes the arrows, and a   *)
(* deleted goal's go with it: moving, duplicating or deleting a box keeps  *)
(* them.                                                                   *)
ArrowsKept ==
    \/ last.kind \in {"addArrow", "removeArrow"}
    \/ last.kind = "deleteGoal" /\ deps = {e \in last.deps : {e[1], e[2]} \subseteq goals}
    \/ last.kind = "none" \/ deps = last.deps

(* A goal an automatic grow leaves inside that box alone joins its Lesson. *)
GrowDecides ==
    Idle /\ last.kind = "autoGrow" /\ last.lesson \in Boxed =>
        \A g \in goals :
            Covering(pos[g]) = {last.lesson} => lessonOf[g] = last.lesson

(* A goal a moved or resized Lesson box leaves behind leaves the Lesson. *)
LeftBehindLeave ==
    Idle /\ last.kind \in {"moveLesson", "resizeLesson"} =>
        \A g \in last.members \cap goals :
            ~Inside(pos[g], box[last.lesson]) => lessonOf[g] # last.lesson

(* And a goal still inside a moved or resized Lesson box stays in it, so   *)
(* with two goals in one box, one can leave while the other stays.         *)
StayersStay ==
    Idle /\ last.kind \in {"moveLesson", "resizeLesson"} =>
        \A g \in last.members \cap goals :
            Inside(pos[g], box[last.lesson]) => lessonOf[g] = last.lesson

(* Each Ambiguity Flag shows exactly when its ambiguity exists. *)
FlagsTruthful == Idle => shown = AmbiguitiesAt(pos)

(* Liveness: once Matt stops acting, membership ends up matching the boxes. *)
Settles == ~Idle ~> (Idle /\ MembershipMatchesBoxes)
=============================================================================
