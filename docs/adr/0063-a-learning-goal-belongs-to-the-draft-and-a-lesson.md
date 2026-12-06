# A Learning Goal belongs to the Draft and to a Lesson

A **Learning Goal** used to belong to a **Section**, and the only path from a goal to a **Lesson** ran through a **Beat**, its Video and that Video's Lesson. The author plans goals on the **Planning Diagram** before Lessons exist and before he knows which Section they fall in, so asking for a Section up front is the wrong question. Decision: a Learning Goal belongs to the **Draft** (the Course's working copy, or a **Commit**'s copy of it) and to at most one Lesson. Its Section is not stored. It is its Lesson's Section, and a goal with no Lesson has none. Moving a Lesson to another Section carries its goals.

We considered keeping the Section and flagging a goal whose Section differs from its Lesson's. We rejected it because two stored facts that must agree will drift apart, and because a goal in no Lesson would still have to name a Section the author hasn't chosen.

## How it lands

Migration 0060 is additive (ADR 0026), so the deployed code and Matt's local app keep working while it runs. It adds:

- an owner key to the course version (`course_version_id`, the same key Sections carry), backfilled from each goal's Section;
- a nullable Lesson (`lesson_id`), null for every existing goal, set to null if the Lesson row is ever hard-deleted;
- one goal order across each course version: goals are renumbered in (Section order, goal order), so they read as they did Section by Section. The per-Section order uniqueness goes.

The old Section column becomes nullable but stays, and it is still read. The owner key stays nullable at the database level, because code from before 0060 inserts goals without it. Every path that creates a goal now writes it: create, restore, Commit and Duplicate Course. The Planning Diagram's legacy import creates goals only through create and restore. Commit and Duplicate also carry each goal's Lesson over to that Lesson's copy. Until every writer sets the owner key, a Commit first fills in the owner key on any of the Draft's goals that lack it, so its completeness check, which counts goals by owner, sees every goal it copies.

A later contract migration drops the Section column and makes the owner key NOT NULL, once no deployed or local code reads the column.

## Consequences

These follow in the next steps of the same spec, once code reads a goal's Section from its Lesson:

- A goal's Lesson must be a live Lesson in the same Draft. Archiving a Lesson clears it on the Lesson's goals in the same transaction, so a goal is never lost by reorganising Lessons.
- Goal order is ordered across the Draft. Until then, create and restore still append at the end of the goal's Section, so a new goal can share an order with another Section's goal. Nothing reads order across Sections yet. Once something does, a move reorders a goal among the goals that share its Lesson, or share having none.
- [ADR 0059](0059-commits-replace-course-versions.md)'s database rename turns the course version owner key into the commit key. It must rename this owner key too, beside the Sections' one.
