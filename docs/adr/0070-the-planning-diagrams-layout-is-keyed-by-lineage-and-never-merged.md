---
status: accepted
supersedes-in-part: the box and arrow storage of the Planning Diagram (spec #2891 and migration 0059: goal and Lesson boxes, goal arrows and Section colours kept in one stored tldraw document)
---

# The Planning Diagram's layout is keyed by Lineage and never merged

Decided in the Branches spec (#3022, Q19, Q26 and Q27, Matt, 2026-12-16). Built by #3024 (arrows drawn from dependencies), #3025 (Placements), #3026 (goals drawn inside their Lesson's box) and #3027 (Scribbles).

## Context

The **Planning Diagram** was stored as one tldraw document per Course: every goal box and Lesson box (keyed by row id), every arrow between goals, the Section colours, and the author's notes and drawings, saved whole with a **Rev**. Most of it mirrored the database. Under **Branches** ([ADR 0069](0069-branches-and-change-requests.md)) that breaks: a goal or Lesson has a different row on each Branch, so boxes go missing, arrows dangle, a Revert has to repoint boxes to restored rows, and a box's geometry and the goal's Lesson disagree from one Branch to the next. Branching and merging the document itself would be a field merge of tldraw JSON: the most work for the least value, and able to corrupt the document.

## Decision

The layout is shared by the whole Course, keyed by **Lineage**, and never branched or merged. It is drawn from three sources:

- **Content**, branched and merged as ADR 0069 says: goals, Lessons, Sections, Learning Goal Dependencies. Arrows between goals are drawn from the dependencies of the Draft shown and never stored.
- **Placements**: one row per box (kind, Lineage, x, y, w, h) or Section colour, saved alone, last write wins. A goal whose Lesson has a box is placed relative to that box, so on each Branch it is drawn inside the Lesson that Branch gives it.
- **Scribbles**: the stored tldraw document keeps only notes, rectangles, drawings and free arrows. Goal and Lesson box records, goal arrows and `meta.sectionColours` are never written to it, and nothing reads them from it. Undo state for one session (`meta.trayDeletion`, `meta.lessonChanges`) stays in the editor and is not stored.

A box is drawn only where the shown Draft has its Lineage. A free arrow bound to a box that isn't drawn is shown unbound at its last end point and kept, never deleted, and is bound again when the box is back.

## Consequences

- A Revert leaves the layout alone. A goal it restores keeps its Lineage, so it is drawn at its last Placement: no repointing. The repointing service is gone.
- "Deleted goal box" and "deleted Lesson box" drift are gone, and so is Restore to Database: no box can point at a missing row. A box whose row vanished from the shown Draft is taken off the canvas, and its Placement is kept.
- Ambiguity Flags and Planning Flags read geometry from Placements, not from the document.
- Migration 0082 rewrote every stored document to Scribbles. It first copied each document into `legacy_document` (and any goal Placement it turned relative into `legacy_placements`), so the restore SQL in its PR puts the old document back byte for byte. Those columns are not in `schema.ts`, and a later contract migration drops them.
- Placements of Lineages no Branch, Draft or Commit holds pile up. They are harmless, and can be cleared later.
