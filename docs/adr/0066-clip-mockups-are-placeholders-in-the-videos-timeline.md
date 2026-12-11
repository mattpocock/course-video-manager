---
status: accepted
supersedes: 0065-clip-mockups-live-inside-real-chapters (its ordering, Chapter membership and absorb-on-archive only)
---

# Clip Mockups are placeholders in the Video's timeline

Decided by Matt in spec #2944 (grilled 2026-12-10). It supersedes part of [ADR 0065](0065-clip-mockups-live-inside-real-chapters.md).

ADR 0065 put each Clip Mockup inside one real Chapter (`clip_mockup.chapter_id`), keyed among that Chapter's Clip Mockups only. Clips kept their own ordering, interleaved with Chapters. So a Video had two orders that met only at a Chapter, and the author had to keep both in his head. He couldn't watch a part-filmed Video as one piece, or film "over" a planned moment in the place it was planned.

## One order

A Clip Mockup's `order` is a **Fractional Index** in the SAME key space as the Video's Clips and Chapters (`COLLATE "C"`, compared with `compareOrderStrings`). Each Clip Mockup holds the place of the Clip the author will film to replace it.

A Clip Mockup's Chapter is positional, as a Clip's already is: the last active Chapter above it, or none. Clip Mockups may sit above the first Chapter, as Clips can. `clip_mockup.chapter_id` stays in the table, but nothing reads it and nothing writes it (new rows and copies leave it NULL). #2846 drops it, with the old Beat and Clip Mockup Chapter tables, on 2027-01-10.

## One Timeline read

Core has one read, `readTimeline`, that returns a Video's active Clips, Chapters and Clip Mockups merged in timeline order, as typed items. On a shared key a Clip comes first, then a Chapter, then a Clip Mockup. Every positioning write reads it, so a new key never lands between an item and a neighbour it can't see.

A Video's **Animatic** (`readAnimatic`, `listAnimaticOrder`) is a projection of that read: its Chapters and Clip Mockups, with each Clip Mockup's Chapter derived by position. The position badge still numbers Clip Mockups across the whole Video, so "number 14" still means the same Clip Mockup.

Readers that describe a filmed Video skip Clip Mockups: `buildVideoChapters` (YouTube chapters, course.json, `cvm video chapters`) and the **Transcript**. Publish refuses while any active Clip Mockup remains, so published output never holds one.

## Writes

Clip Mockup create and move key into the shared space under `lockAnimatic`, behind the Draft guard, as before.

- With no placement, a run appends at the end of the Video.
- With a Chapter, a run lands after that Chapter's last item, Clips included, before the next Chapter.
- A batch `chapter` entry opens a real Chapter at that point of the run, so the Clip Mockups after it fall under it.
- A move lands right before or right after another Clip Mockup, at the end of a Chapter, or at the end of the Video. It writes only `order`.

Archiving a Chapter writes nothing to its Clip Mockups. They stay where they are and fall under the Chapter above, exactly as its Clips do. So the absorb step goes, and so does the refusal to archive a Video's only Chapter while it holds Clip Mockups: unchaptered Clip Mockups are a real state.

## Copies

Commit, Duplicate Video and Duplicate Course copy each Clip Mockup's shared-space `order` as it is, whether or not the Chapter above it is copied. Duplicate Video keeps its Clips' and Chapters' keys too, so the copy's timeline is the original's. A Video duplicated without its Clips copies the Chapters that hold a Clip Mockup, by position.

## Migrating what exists

Migration 0067 moves every row set alike: the Draft, each Commit and Standalone Videos. It first copies every Clip Mockup, active and archived, as it is, into `clip_mockup_archive`. Then each Clip Mockup goes after the last active Clip of its Chapter (or straight after the Chapter, if it has none) and before the next active Chapter, keeping the Clip Mockups' relative order. A Clip Mockup whose Chapter is missing or archived goes above the first active Chapter, where the Animatic showed it. Archived Clip Mockups follow the same rules. A Video with no Clips keeps today's order.

It drops nothing and makes nothing NOT NULL, so it is a two-way door: restore SQL puts every `order` and `chapter_id` back from the archive. Clip Mockups created after the migration keep their shared-space keys, so restore only alongside a code revert.

## What this supersedes in ADR 0065

- "Two orderings meet at a Chapter", and "Clip keys and Clip Mockup keys never share a space".
- A Clip Mockup belonging to its Chapter by `chapter_id`.
- Absorbing Clip Mockups on Chapter archive, and the only-Chapter refusal.
- "A Video's Animatic is its Chapters in timeline order, each followed by its Clip Mockups".

ADR 0065's Draft guard, Clear Animatic and Publish gate stand.
