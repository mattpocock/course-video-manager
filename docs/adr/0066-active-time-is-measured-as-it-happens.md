---
status: accepted
---

# Active Time is measured as it happens, and filming comes from Recording Sessions

Decided in spec #2940 (Matt on cookout #personal, 2026-12-09), with **Editing** split out as its own Activity on 2026-12-10, and **Diagramming** added and each stretch tied to its Course the same day. Since #2959 (Matt on cookout #cvm, 2026-12-14) the video editor's Activity follows its Filming toggle: **video review** with it off, filming with it on. Video review takes animatic review's place in the precedence, just above it. Animatic review (the Animatic page, now gone) and editing stay on the spans that carry them, and nothing records them any more (migration 0068 only widens the CHECK).

The CVM could say how much Footage was filmed (**Finished Minutes**) but nothing about the time spent producing it, and that time can't be worked out after the fact: the planning tables keep only their current state, and their timestamps are rewritten in bulk. So **Active Time** is measured directly, as it happens, and nothing is backfilled.

## Two sources, one read

- **UI stretches** (`active_time_span`). The browser counts while a CVM tab is visible, focused and interacted with (an input, or a media element playing), and labels each stretch with the Activity of its route and the Course or Video its URL names. The idle cut-off is strict: after 2 minutes with no interaction the stretch ends at the last interaction, and the gap counts nothing. Losing focus ends it at once. The route-to-Activity table is one list, `features/active-time/activity-of-path.ts`; the popups (teleprompter, pop-out chat, diagram render) map to no Activity and never count.
- **Recording Sessions**, as filming, from start to stop. Matt films with another window focused and without touching the CVM, so UI focus would cut filming into fragments. A Recording Session is already an exact server-side record of it.

`getActiveTimeByActivity` unions the two, cuts them at the window bounds, and counts each instant once, for the highest Activity covering it: filming, then diagramming, editing, video review, animatic review, planning, other (`ACTIVITIES_BY_PRECEDENCE`). Diagramming (the Diagram Playground focused) ranks just under filming, and filming outranks it, because Matt draws in the Playground while he films: during a Recording Session that time is filming. Editing ranks next because it is the filming workflow's other half; the rest of the order only matters when two machines or two tabs overlap.

## Each stretch names its Course

A span keeps `course_id` and `video_id`, both nullable. The browser sends the ids its URL names (a Course's pages name the Course; a Video's tabs and its Streaming tab name the Video). The server keeps only ids that exist, and when the page named only a Video, takes the Course from the Video's Lesson, Section and Draft or Commit. A Recording Session takes its Video's Course when it is read. `course_id` is the Course row itself, the one id that stays the same across a Course's Draft and every Commit of it: never a Commit's id. A standalone or Pitch Video, the Diagram Playground (a Diagram belongs to no Course) and every other page tie to no Course, and are reported as unattributed. Where two stretches of the winning Activity overlap, the instant goes to one with a Course.

Both are foreign keys with `ON DELETE SET NULL`, so deleting a Course or Video clears the tie and keeps the time. No Commit, duplicate or copy carries a span: a copy was never worked on (`version-copy-manifest.ts`).

## Where a Recording Session ends

`recording_session.stopped_at` is its start plus the `fileTime` of its `recording-stopped` event: on the Session's own clock, and the same however often the event is replayed. A crashed Session is not stamped, because its `recording-crashed` event arrives when the recorder service next starts, which may be hours later. One with no `stopped_at` (crashed, or from before the column) counts to its last Clip's end; one still recording counts to now. None counts beyond 12 hours, so a Session whose stop was never heard can't fill a week.

## Writes are idempotent and private

The browser names each stretch with a UUID built from a random page id and a counter, sends it every 30 seconds while it is open and again when it closes (by `sendBeacon` when the page goes away), as ago-offsets that the server turns into timestamps with its own clock. The server upserts by id, only ever extending `ended_at`, so a re-send or a retry is harmless and a skewed Remote Box clock doesn't matter. Nothing is sent but the span, its Activity and the ids of its Course and Video: no titles or paths.
