---
status: accepted
supersedes:
  - 0030-clip-mockup-chapters-share-the-clip-mockup-order-space
  - 0015-video-level-segment-planning
  - 0017-adopt-beat-as-planning-unit-name
---

# Clip Mockups live inside real Chapters

Decided by Matt in the Planning redesign, spec #2837 (grilled 2026-12-03, edited 2026-12-04). It supersedes [ADR 0030](0030-clip-mockup-chapters-share-the-clip-mockup-order-space.md), [ADR 0015](0015-video-level-segment-planning.md) and [ADR 0017](0017-adopt-beat-as-planning-unit-name.md): their "a Beat and a Chapter never reconcile" is reversed.

A Video used to be planned up to four times: as **Beats**, as **Clip Mockup Chapters** over its **Clip Mockups**, as a **Script**, and, once filmed, as its real **Chapters**. Each was a copy of the others, and the copies drifted. A Beat title, a Clip Mockup Chapter title and a Chapter title could all name the same part of a Video and disagree.

Now the plan exists once, in the Video's real Chapters. A Chapter groups the Clips filmed under it and the Clip Mockups planned for it, and serves one or more **Learning Goals** of its Section. Beats and Clip Mockup Chapters go away.

## Two orderings meet at a Chapter

A Clip Mockup belongs to exactly one Chapter of its own Video (`clip_mockup.chapter_id`). Its `order` is a **Fractional Index** among the Clip Mockups of that Chapter. Clips keep their own ordering, interleaved with Chapters on the timeline as before. Clip keys and Clip Mockup keys never share a space.

So the two orderings meet only at the Chapter. Moving a Chapter carries its Clips and its Clip Mockups together, and nothing is re-parented by accident. A Chapter with no Clip Mockups is normal: the author mocks only the parts that need it.

A Video's **Animatic** is its Chapters in timeline order, each followed by its Clip Mockups in their own order. One shared read builds it, and every surface that shows an Animatic reads it. The position badge still numbers Clip Mockups across the whole Video, so "number 14" is still the number the CLI takes.

## Why nesting replaces the shared order space

ADR 0030 put Clip Mockup Chapters in the Clip Mockups' own order space, with no foreign key, because membership read from one sorted list can never go stale. That was right while the divider was a navigation aid with nothing hanging off it.

A real Chapter is not that. It already has its own place on the timeline, among Clips, and it now carries Learning Goals and Comments. It can't also hold a place in the Clip Mockups' key space without two orderings fighting over one row. A parent key is the honest shape once the parent is a real noun.

ADR 0030's best property survives: an organisational verb never destroys frames or speech. Archiving a Chapter moves its active Clip Mockups into the Chapter above, after that Chapter's own, or into the Chapter below if it was the first. Archiving a Video's only Chapter while it holds active Clip Mockups is refused. During the expand, `clip_mockup.chapter_id` was nullable and a deleted Chapter set it to null, so no frame was ever lost by a cascade. The contract (0066, #2846) makes it required with no `ON DELETE` action: hard-deleting a Chapter that still holds Clip Mockups is refused, and deleting the Video takes both.

## Why Clip Mockup writes join the Draft guard

ADR 0030 left Clip Mockup Chapters outside the Draft guard, because Clip Mockups sat outside it. That asymmetry is reversed. A Clip Mockup now hangs off a Chapter, which is guarded, and a Commit is immutable, so Clip Mockup and Clip Mockup Comment writes go through the Draft guard as Chapter writes already do.

The Clip Mockup verbs stay Local-only, because a frame and a WAV are files on the author's machine. Chapter verbs stay usable from a Remote Box.

A Chapter rename is a save under a **Rev**, like every other planning noun. Moves and archives are not saves.

## Copies

The `commit` copy path, Duplicate Video and Duplicate Course copy Chapters first, with fresh ids. They then point each Clip Mockup's Chapter key, each Clip Mockup Comment's Chapter key and each Chapter–Learning Goal link at the copies. Learning Goals are remapped through the Section copy. The copy completeness check covers `chapter_learning_goal`.

## Converting what exists

"Filmed" means a Video with at least one active Clip. The rules apply to every row set, the Draft and each Commit, and to Standalone Videos.

- **An unfilmed Video with Clip Mockup Chapters**: each becomes a real Chapter with its name, in order. Each Clip Mockup moves into the Chapter above it. Clip Mockups above the first divider go into a new first Chapter named "Intro". Comments on a Clip Mockup Chapter move to its new Chapter.
- **An unfilmed Video with Beats**: each Beat becomes a real Chapter, with its title, order and Learning Goal links. A non-empty Beat Description becomes a Clip Mockup Comment on that Chapter. Beat kind is dropped.
- **An unfilmed Video with both**: the Clip Mockup Chapters win, and the Beats and their links are dropped.
- **An unfilmed Video with Clip Mockups and no Clip Mockup Chapters**: one "Intro" Chapter holds them.
- **A filmed Video**: its real Chapters are kept. Its active Clip Mockups are archived. Its Clip Mockup Chapters, the comments pinned to them, its Beats and their Learning Goal links are dropped.

The Script is not converted. It is a screenplay, not a checklist. It stays in `video.script` as the read-only **Old Script**, and the new **Setup Instructions** start empty.

The schema changes in order, so the previous code keeps working while each deploys: an additive expand, then the Clip Mockup Chapter conversion, then the Beat conversion, and the contract last, contract-first under [ADR 0026](0026-migrations-applied-by-hand.md). Converted rows are archived until the contract drops their tables.

The contract homes what the conversions left without a Chapter before it makes the key required. An active Clip Mockup goes into its Video's first active Chapter, or a new "Intro" when there is none. An archived one goes into its Video's first Chapter, active ones first, and is removed only on a Video with no Chapter at all. Copies of a Video, a Commit or a Course leave behind a Clip Mockup whose Chapter stays behind.

The contract is split in two so it can be undone. 0066 requires the Chapter, but drops nothing: it copies every Clip Mockup it moves or removes into `clip_mockup_archive` (and the removed ones' comments into `clip_mockup_comment_archive`), and leaves `beat`, `beat_learning_goal`, `clip_mockup_chapter` and the comment's Clip Mockup Chapter key in place, undeclared in the Drizzle schema so no code can use them again. A later migration drops them, after a month's trial.

## Clear Animatic and the Publish gate

Once a Video is filmed, its Animatic has done its job. **Clear Animatic** archives every active Clip Mockup of a Video. It is not a **Purge**: nothing is deleted.

An Animatic must never ship by accident. Publish Readiness lists every Video that would ship in full while it still has active Clip Mockups, and Publish refuses until they are cleared. Placeholder and withheld Lessons, and Shorts in the Posting Queue, are not gated, so an unfinished Lesson can still be planned while its Course ships.
