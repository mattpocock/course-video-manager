----------------------------- MODULE PlanningSync -----------------------------
(***************************************************************************)
(* Two tabs on one Course's Planning Diagram, and the database.            *)
(*                                                                         *)
(* Builds on PlanningDiagram.tla with membership abstracted: a gesture is  *)
(* one settled step, and Facts stand for the goal arrows and memberships   *)
(* (Learning Goal Dependencies and lessonId rows). A tab keeps them in its *)
(* goal store (database-store.ts), which writes each edit through, and     *)
(* draws them on its canvas. The canvas is the tldraw document            *)
(* (document-store.ts): saved after a stillness, one save at a time, each  *)
(* carrying the Rev this tab last read or saved; the database refuses a    *)
(* stale Rev (a Stale Write). Refocusing revalidates the route's loader,   *)
(* and both stores adopt what it read.                                     *)
(*                                                                         *)
(* Lesson order is rows too: a Lesson moved into another Section, before  *)
(* a Lesson there or at its end, goes in the goal store's line with that  *)
(* anchor and no Rev. Its box carries its Section in the document. Not    *)
(* modelled: a reorder within a Section, Lessons added or deleted. The    *)
(* tray's Undo toast sends one more such move (back before the Lesson     *)
(* that followed it there, or at the end), so MoveLesson covers it.       *)
(*                                                                         *)
(* Not modelled: box positions, the content of a layout, the save delay's    *)
(* length, flush on hide, loop refusals, canvas undo, other writers.       *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS
    Tabs, Facts,
    Lessons, Sections,
    None,           \* no goal write or save answer on its way
    MaxEdits,       \* gestures in all, so Matt stops acting
    MaxFocus,       \* refocuses in all
    Fixes           \* which of the target's changes to origin/main are in:
                    \* "camera": adopting a newer document keeps the camera
                    \* (#3085). "skip": a save is skipped only when nothing
                    \* is on its way. "retry": a save that fails to arrive
                    \* is retried, with backoff, until it lands or meets a
                    \* Stale Write (#3092, #3093: in the code). The target
                    \* has all. Each PlanningSync.today-*.cfg leaves out one
                    \* the code lacks, and the PR that builds it deletes it.

ASSUME Fixes \subseteq {"camera", "skip", "retry"}
ASSUME None \notin Lessons /\ Sections # {}

VARIABLES
    dbRows,         \* the Facts the database holds
    dbOrder,        \* the database's Lessons: each Section's, in order
    order,          \* each tab's goal store: its Lessons, each Section's in order
    misplaced,      \* history: a tab's move landed in another order than it shows
    dbDoc, dbRev,   \* the saved document and its Rev
    store,          \* each tab's goal store: the Facts it holds
    goalOut,        \* each tab's goal write on its way, or None
    goalHeld,       \* a read arrived while it was on its way (readWhileSending)
    canvas,         \* each tab's document: [facts, layout]
    redraw,         \* the runtime has yet to draw the store's Facts
    rev, last,      \* the Rev and document this tab last read or saved
    timer,          \* a save is waiting for the stillness
    queue,          \* documents captured for saving, in order
    reply,          \* the database's answer to the head of the queue, or None
    readHeld,       \* a read to make once nothing is waiting or on its way
    load,           \* the loader: idle, asked, or what it read
    error,          \* the toast on screen: "none", "conflict", "failed"
    failures,       \* history: the failures this tab has met
    jumped,         \* history: an adoption moved the camera
    edits, focuses  \* counters for the bounds, over both tabs

vars == <<dbRows, dbOrder, order, misplaced, dbDoc, dbRev, store, goalOut, goalHeld, canvas, redraw,
          rev, last, timer, queue, reply, readHeld, load, error, failures,
          jumped, edits, focuses>>

Layouts == Tabs \cup {"start"}   \* who last moved a box

(* Lesson order: each Section's Lessons in order, each Lesson in one.     *)
Range(q) == {q[i] : i \in 1..Len(q)}
Lists == UNION {{q \in [1..n -> Lessons] : Cardinality(Range(q)) = n} :
                n \in 0..Cardinality(Lessons)}
Orders == {o \in [Sections -> Lists] :
              \A l \in Lessons : Cardinality({s \in Sections : l \in Range(o[s])}) = 1
              /\ \A s, r \in Sections : s # r => Range(o[s]) \cap Range(o[r]) = {}}
SectionOf(o, l) == CHOOSE s \in Sections : l \in Range(o[s])
IndexOf(q, l) == CHOOSE i \in 1..Len(q) : q[i] = l
Boxes(o) == [l \in Lessons |-> SectionOf(o, l)]
(* moveToSection: before the anchor if it is in Section s, else at its end. *)
Move(o, l, s, b) ==
    LET rest == [r \in Sections |-> SelectSeq(o[r], LAMBDA m : m # l)]
        q == rest[s]
        at == IF b \in Range(q) THEN IndexOf(q, b) ELSE Len(q) + 1
    IN [rest EXCEPT ![s] = SubSeq(q, 1, at - 1) \o <<l>> \o SubSeq(q, at, Len(q))]
(* Two Lessons both lists hold, in a different order in each. *)
Disagree(p, q) ==
    \E m, n \in Range(p) \cap Range(q) :
        m # n /\ (IndexOf(p, m) < IndexOf(p, n)) # (IndexOf(q, m) < IndexOf(q, n))

Docs == [facts : SUBSET Facts, layout : Layouts, boxes : [Lessons -> Sections]]

StartOf(o) == [facts |-> {}, layout |-> "start", boxes |-> Boxes(o)]

Sending(t) == Len(queue[t]) + (IF reply[t] = None THEN 0 ELSE 1)
Unsaved(t) == canvas[t] # last[t]

(* A gesture is one settled step: the tab is drawn and nothing is pending. *)
CanAct(t) == ~redraw[t] /\ edits < MaxEdits

(* changed(): restart the stillness timer. Matt's new gesture replaces    *)
(* the old toast.                                                          *)
Changed(t) == timer' = [timer EXCEPT ![t] = TRUE]

-----------------------------------------------------------------------------
(* Matt *)

MoveBox(t) ==
    /\ CanAct(t)
    /\ canvas' = [canvas EXCEPT ![t].layout = t]
    /\ edits' = edits + 1
    /\ error' = [error EXCEPT ![t] = "none"]
    /\ Changed(t)
    /\ UNCHANGED <<dbRows, dbOrder, order, misplaced, dbDoc, dbRev, store,
                   goalOut, goalHeld, redraw, rev, last, queue, reply,
                   readHeld, load, failures, jumped, focuses>>

(* Draw or remove an arrow, or move a goal in or out of a Lesson. The goal *)
(* store sends one write at a time.                                        *)
EditFact(t, f) ==
    /\ CanAct(t) /\ goalOut[t] = None
    /\ LET v == f \notin store[t]
           s == IF v THEN store[t] \cup {f} ELSE store[t] \ {f}
       IN /\ store' = [store EXCEPT ![t] = s]
          /\ canvas' = [canvas EXCEPT ![t].facts = s]
          /\ goalOut' = [goalOut EXCEPT ![t] = [kind |-> "fact", fact |-> f, value |-> v]]
    /\ edits' = edits + 1
    /\ error' = [error EXCEPT ![t] = "none"]
    /\ Changed(t)
    /\ UNCHANGED <<dbRows, dbOrder, order, misplaced, dbDoc, dbRev, goalHeld,
                   redraw, rev, last, queue, reply, readHeld, load, failures,
                   jumped, focuses>>

(* Drag Lesson l into another Section s, before Lesson b there, or at its *)
(* end with b = None (Move to Section). The store moves it at once, its   *)
(* box takes the new Section, and the move is sent with its anchor.       *)
MoveLesson(t, l, s, b) ==
    /\ CanAct(t) /\ goalOut[t] = None
    /\ SectionOf(order[t], l) # s
    /\ b \in Range(order[t][s]) \cup {None}
    /\ LET o == Move(order[t], l, s, b)
       IN /\ order' = [order EXCEPT ![t] = o]
          /\ canvas' = [canvas EXCEPT ![t].boxes = Boxes(o)]
    /\ goalOut' = [goalOut EXCEPT ![t] =
                     [kind |-> "move", lesson |-> l, section |-> s, before |-> b]]
    /\ edits' = edits + 1
    /\ error' = [error EXCEPT ![t] = "none"]
    /\ Changed(t)
    /\ UNCHANGED <<dbRows, dbOrder, misplaced, dbDoc, dbRev, store, goalHeld,
                   redraw, rev, last, queue, reply, readHeld, load, failures,
                   jumped, focuses>>

(* A refocus revalidates the loader (useRevalidateOnFocus). *)
Focus(t) ==
    /\ focuses < MaxFocus
    /\ load' = [load EXCEPT ![t] = [kind |-> "asked"]]
    /\ focuses' = focuses + 1
    /\ UNCHANGED <<dbRows, dbOrder, order, misplaced, dbDoc, dbRev, store,
                   goalOut, goalHeld, canvas, redraw, rev, last, timer, queue,
                   reply, readHeld, error, failures, jumped, edits>>

-----------------------------------------------------------------------------
(* The goal store *)

(* The write lands, or fails: then a toast, and the database is read again *)
(* to show the saved goals. A read held while it was out is made now.      *)
(* A move lands before its anchor, or at the end if the other tab took   *)
(* the anchor out of the Section; so once it lands it is read back.       *)
GoalAnswer(t) ==
    /\ goalOut[t] # None
    /\ LET w == goalOut[t] IN
       \/ /\ IF w.kind = "fact"
             THEN /\ dbRows' = IF w.value THEN dbRows \cup {w.fact}
                               ELSE dbRows \ {w.fact}
                  /\ UNCHANGED <<dbOrder, misplaced>>
             ELSE LET o == Move(dbOrder, w.lesson, w.section, w.before)
                  IN /\ dbOrder' = o
                     /\ misplaced' = [misplaced EXCEPT ![t] =
                                        @ \/ Disagree(o[w.section], order[t][w.section])]
                     /\ UNCHANGED dbRows
          /\ UNCHANGED <<error, failures>>
          /\ load' = IF goalHeld[t] \/ w.kind = "move"
                     THEN [load EXCEPT ![t] = [kind |-> "asked"]] ELSE load
       \/ /\ UNCHANGED <<dbRows, dbOrder, misplaced>>
          /\ error' = [error EXCEPT ![t] = "failed"]
          /\ failures' = [failures EXCEPT ![t] = @ \cup {"failed"}]
          /\ load' = [load EXCEPT ![t] = [kind |-> "asked"]]
    /\ goalOut' = [goalOut EXCEPT ![t] = None]
    /\ goalHeld' = [goalHeld EXCEPT ![t] = FALSE]
    /\ UNCHANGED <<order, dbDoc, dbRev, store, canvas, redraw, rev, last,
                   timer, queue, reply, readHeld, jumped, edits, focuses>>

-----------------------------------------------------------------------------
(* The document store *)

(* readHeldBack: once nothing is waiting or on its way, make a held read. *)
ReadBack(t, held, sending, waiting) ==
    IF held /\ sending = 0 /\ ~waiting
    THEN /\ readHeld' = [readHeld EXCEPT ![t] = FALSE]
         /\ load' = [load EXCEPT ![t] = [kind |-> "asked"]]
    ELSE /\ readHeld' = [readHeld EXCEPT ![t] = held]
         /\ UNCHANGED load

(* The stillness ends: capture the canvas, unless it is what was saved.  *)
(* Without "skip" that check ignores a save on its way, so an edit that   *)
(* returns the canvas to the last answered document while a different    *)
(* one is being saved is never sent (#3092). "skip": only when nothing is *)
(* on its way.                                                             *)
TimerFires(t) ==
    /\ timer[t]
    /\ timer' = [timer EXCEPT ![t] = FALSE]
    /\ IF canvas[t] = last[t] /\ ("skip" \notin Fixes \/ Sending(t) = 0)
       THEN /\ ReadBack(t, readHeld[t], Sending(t), FALSE)
            /\ UNCHANGED queue
       ELSE /\ queue' = [queue EXCEPT ![t] = Append(@, canvas[t])]
            /\ UNCHANGED <<readHeld, load>>
    /\ UNCHANGED <<dbRows, dbOrder, order, misplaced, dbDoc, dbRev, store,
                   goalOut, goalHeld, canvas, redraw, rev, last, reply, error,
                   failures, jumped, edits, focuses>>

(* The database answers the head of the queue, sent with the tab's Rev    *)
(* once the save before it was answered.                                   *)
DbSaveArrives(t) ==
    /\ queue[t] # <<>> /\ reply[t] = None
    /\ LET doc == Head(queue[t]) IN
       IF rev[t] = dbRev
       THEN /\ dbDoc' = doc /\ dbRev' = dbRev + 1
            /\ reply' = [reply EXCEPT ![t] = [kind |-> "ok", rev |-> dbRev + 1, doc |-> doc]]
       ELSE /\ UNCHANGED <<dbDoc, dbRev>>
            /\ reply' = [reply EXCEPT ![t] = [kind |-> "refused"]]
    /\ queue' = [queue EXCEPT ![t] = Tail(@)]
    /\ UNCHANGED <<dbRows, dbOrder, order, misplaced, store, goalOut, goalHeld,
                   canvas, redraw, rev, last, timer, readHeld, load, error,
                   failures, jumped, edits, focuses>>

(* The save fails to arrive (offline, a server error). *)
DbSaveFails(t) ==
    /\ queue[t] # <<>> /\ reply[t] = None
    /\ reply' = [reply EXCEPT ![t] = [kind |-> "failed"]]
    /\ queue' = [queue EXCEPT ![t] = Tail(@)]
    /\ UNCHANGED <<dbRows, dbOrder, order, misplaced, dbDoc, dbRev, store,
                   goalOut, goalHeld, canvas, redraw, rev, last, timer, readHeld,
                   load, error, failures, jumped, edits, focuses>>

(* ok: the new Rev. Stale Write: cancel the timer, toast, and read again   *)
(* once the queue is empty. Failed: toast; without "retry" the save is not *)
(* retried (#3093), and with it the timer runs again (the backoff) to      *)
(* resend.                                                                 *)
Reply(t) ==
    /\ reply[t] # None
    /\ LET r == reply[t]
           waiting == \/ timer[t] /\ r.kind # "refused"
                      \/ r.kind = "failed" /\ "retry" \in Fixes
           held == readHeld[t] \/ r.kind = "refused"
       IN /\ rev' = IF r.kind = "ok" THEN [rev EXCEPT ![t] = r.rev] ELSE rev
          /\ last' = IF r.kind = "ok" THEN [last EXCEPT ![t] = r.doc] ELSE last
          /\ timer' = [timer EXCEPT ![t] = waiting]
          /\ error' = IF r.kind = "refused" THEN [error EXCEPT ![t] = "conflict"]
                      ELSE IF r.kind = "failed" THEN [error EXCEPT ![t] = "failed"]
                      ELSE error
          /\ failures' = IF r.kind = "ok" THEN failures
                         ELSE [failures EXCEPT ![t] = @ \cup
                                 {IF r.kind = "refused" THEN "conflict" ELSE "failed"}]
          /\ ReadBack(t, held, Len(queue[t]), waiting)
    /\ reply' = [reply EXCEPT ![t] = None]
    /\ UNCHANGED <<dbRows, dbOrder, order, misplaced, dbDoc, dbRev, store,
                   goalOut, goalHeld, canvas, redraw, queue, jumped, edits,
                   focuses>>

-----------------------------------------------------------------------------
(* Revalidation *)

LoaderReads(t) ==
    /\ load[t].kind = "asked"
    /\ load' = [load EXCEPT ![t] = [kind |-> "read", rows |-> dbRows,
                                     order |-> dbOrder, doc |-> dbDoc, rev |-> dbRev]]
    /\ UNCHANGED <<dbRows, dbOrder, order, misplaced, dbDoc, dbRev, store,
                   goalOut, goalHeld, canvas, redraw, rev, last, timer, queue,
                   reply, readHeld, error, failures, jumped, edits, focuses>>

(* The page's effects run in order: the goal store adopts the rows unless *)
(* a write is on its way; then the document store adopts a newer Rev      *)
(* unless a save waits or is on its way. Applying a document draws its    *)
(* arrows only where the store holds them (withoutStaleGoalArrows), and   *)
(* the runtime draws the store's missing ones after (Redraw).             *)
Arrive(t) ==
    /\ load[t].kind = "read"
    /\ LET a == load[t]
           busy == goalOut[t] # None
           s == IF busy THEN store[t] ELSE a.rows
           o == IF busy THEN order[t] ELSE a.order
           hold == timer[t] \/ Sending(t) > 0
           apply == ~hold /\ a.rev > rev[t]
       IN /\ store' = [store EXCEPT ![t] = s]
          /\ order' = [order EXCEPT ![t] = o]
          /\ misplaced' = [misplaced EXCEPT ![t] = @ /\ busy]
          /\ goalHeld' = [goalHeld EXCEPT ![t] = @ \/ busy]
          /\ readHeld' = [readHeld EXCEPT ![t] = @ \/ hold]
          /\ IF apply
             THEN LET shown == [facts |-> a.doc.facts \cap s, layout |-> a.doc.layout,
                                boxes |-> a.doc.boxes]
                  IN /\ canvas' = [canvas EXCEPT ![t] = shown]
                     /\ last' = [last EXCEPT ![t] = shown]
                     /\ rev' = [rev EXCEPT ![t] = a.rev]
                     /\ jumped' = [jumped EXCEPT ![t] = ("camera" \notin Fixes)]
             ELSE UNCHANGED <<canvas, last, rev, jumped>>
          /\ redraw' = [redraw EXCEPT ![t] = @ \/ apply \/ s # store[t] \/ o # order[t]]
    /\ load' = [load EXCEPT ![t] = [kind |-> "idle"]]
    /\ UNCHANGED <<dbRows, dbOrder, dbDoc, dbRev, goalOut, timer, queue, reply, error,
                   failures, edits, focuses>>

(* The runtime draws the store's Facts (deriveArrows, containGoals), and  *)
(* each Lesson box's Section.                                              *)
Redraw(t) ==
    /\ redraw[t]
    /\ redraw' = [redraw EXCEPT ![t] = FALSE]
    /\ canvas' = [canvas EXCEPT ![t].facts = store[t], ![t].boxes = Boxes(order[t])]
    /\ IF canvas[t].facts # store[t] \/ canvas[t].boxes # Boxes(order[t])
       THEN Changed(t) ELSE UNCHANGED timer
    /\ UNCHANGED <<dbRows, dbOrder, order, misplaced, dbDoc, dbRev, store, goalOut, goalHeld, rev, last,
                   queue, reply, readHeld, load, error, failures, jumped,
                   edits, focuses>>

-----------------------------------------------------------------------------
(* One starting order, every Section holding a Lesson where there are     *)
(* enough: the Lessons are interchangeable, so one stands for them all.    *)
StartOrder ==
    CHOOSE o \in Orders :
        Cardinality(Lessons) >= Cardinality(Sections) => \A s \in Sections : o[s] # <<>>

Init ==
    /\ dbOrder = StartOrder
    /\ order = [t \in Tabs |-> dbOrder]
    /\ misplaced = [t \in Tabs |-> FALSE]
    /\ dbRows = {} /\ dbDoc = StartOf(dbOrder) /\ dbRev = 0
    /\ store = [t \in Tabs |-> {}]
    /\ goalOut = [t \in Tabs |-> None]
    /\ goalHeld = [t \in Tabs |-> FALSE]
    /\ canvas = [t \in Tabs |-> StartOf(dbOrder)]
    /\ redraw = [t \in Tabs |-> FALSE]
    /\ rev = [t \in Tabs |-> 0]
    /\ last = [t \in Tabs |-> StartOf(dbOrder)]
    /\ timer = [t \in Tabs |-> FALSE]
    /\ queue = [t \in Tabs |-> <<>>]
    /\ reply = [t \in Tabs |-> None]
    /\ readHeld = [t \in Tabs |-> FALSE]
    /\ load = [t \in Tabs |-> [kind |-> "idle"]]
    /\ error = [t \in Tabs |-> "none"]
    /\ failures = [t \in Tabs |-> {}]
    /\ jumped = [t \in Tabs |-> FALSE]
    /\ edits = 0
    /\ focuses = 0

System(t) ==
    \/ GoalAnswer(t) \/ TimerFires(t) \/ DbSaveArrives(t)
    \/ DbSaveFails(t) \/ Reply(t)
    \/ LoaderReads(t) \/ Arrive(t) \/ Redraw(t)

Next ==
    \E t \in Tabs :
        \/ MoveBox(t) \/ Focus(t) \/ (\E f \in Facts : EditFact(t, f))
        \/ \E l \in Lessons, s \in Sections, b \in Lessons \cup {None} :
               MoveLesson(t, l, s, b)
        \/ System(t)

(* Weak fairness on every system step but a failure, and strong fairness *)
(* on a save arriving: a save resent again and again lands at last.       *)
Fair(t) ==
    /\ WF_vars(GoalAnswer(t)) /\ WF_vars(TimerFires(t))
    /\ SF_vars(DbSaveArrives(t))
    /\ WF_vars(Reply(t)) /\ WF_vars(LoaderReads(t)) /\ WF_vars(Arrive(t))
    /\ WF_vars(Redraw(t))

Spec == Init /\ [][Next]_vars /\ \A t \in Tabs : Fair(t)

(* The tabs are interchangeable, so a safety model may check one state per *)
(* renaming of them. Not for liveness, where symmetry is unsound.          *)
Symmetry == Permutations(Tabs)

-----------------------------------------------------------------------------
(* Invariants *)

TypeOK ==
    /\ dbRows \subseteq Facts /\ dbDoc \in Docs /\ dbRev \in Nat
    /\ dbOrder \in Orders
    /\ \A t \in Tabs :
        /\ order[t] \in Orders
        /\ store[t] \subseteq Facts /\ canvas[t] \in Docs /\ last[t] \in Docs
        /\ rev[t] \in 0..dbRev
        /\ error[t] \in {"none", "conflict", "failed"}

(* Adopting a newer Rev never loses a goal arrow or a membership: a tab's *)
(* own write on its way survives every read, and once drawn the canvas    *)
(* shows exactly the Facts its store holds.                               *)
AdoptKeepsFacts ==
    \A t \in Tabs :
        /\ goalOut[t] # None /\ goalOut[t].kind = "fact" =>
               (goalOut[t].fact \in store[t]) = goalOut[t].value
        /\ ~redraw[t] => canvas[t].facts = store[t]

(* Likewise a move: while it is on its way the tab shows the Lesson where *)
(* it was dropped, and once drawn each box shows its Lesson's Section.    *)
AdoptKeepsMoves ==
    \A t \in Tabs :
        /\ goalOut[t] # None /\ goalOut[t].kind = "move" =>
               SectionOf(order[t], goalOut[t].lesson) = goalOut[t].section
        /\ ~redraw[t] => canvas[t].boxes = Boxes(order[t])

(* A move that lands in another order than its tab shows (the Lessons    *)
(* both hold in the target Section, ordered differently) always has a     *)
(* read of the database on its way, held or asked, until the tab adopts   *)
(* it.                                                                     *)
MoveLandsAsShown ==
    \A t \in Tabs : misplaced[t] => load[t].kind # "idle" \/ goalHeld[t]

(* An error never shows without a failure. *)
ErrorOnlyAfterFailure ==
    \A t \in Tabs :
        /\ error[t] = "conflict" => "conflict" \in failures[t]
        /\ error[t] = "failed" => "failed" \in failures[t]

(* Refocusing never moves the camera (#3085). *)
CameraStaysPut == \A t \in Tabs : ~jumped[t]

(* Liveness: every save ends up stored, or shows a conflict error. *)
SaveStoredOrConflict ==
    \A t \in Tabs : Unsaved(t) ~> (~Unsaved(t) \/ error[t] = "conflict")

(* Weaker: stored, or shows any error. Without "skip" even this fails. *)
SaveResolves ==
    \A t \in Tabs : Unsaved(t) ~> (~Unsaved(t) \/ error[t] # "none")

=============================================================================
