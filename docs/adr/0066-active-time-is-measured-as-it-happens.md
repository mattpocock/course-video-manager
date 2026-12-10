---
status: accepted
---

# Active Time is measured as it happens, and filming comes from Recording Sessions

Decided in spec #2940 (Matt on cookout #personal, 2026-12-09), with **Editing** split out as its own Activity on 2026-12-10.

The CVM could say how much Footage was filmed (**Finished Minutes**) but nothing about the time spent producing it, and that time can't be worked out after the fact: the planning tables keep only their current state, and their timestamps are rewritten in bulk. So **Active Time** is measured directly, as it happens, and nothing is backfilled.

## Two sources, one read

- **UI stretches** (`active_time_span`). The browser counts while a CVM tab is visible, focused and interacted with (an input, or a media element playing), and labels each stretch with the Activity of its route. The idle cut-off is strict: after 2 minutes with no interaction the stretch ends at the last interaction, and the gap counts nothing. Losing focus ends it at once. The route-to-Activity table is one list, `features/active-time/activity-of-path.ts`; the popups (teleprompter, pop-out chat, diagram render) map to no Activity and never count.
- **Recording Sessions**, as filming, from start to stop. Matt films with another window focused and without touching the CVM, so UI focus would cut filming into fragments. A Recording Session is already an exact server-side record of it.

`getActiveTimeByActivity` unions the two, cuts them at the window bounds, and counts each instant once, for the highest Activity covering it: filming, then editing, animatic review, planning, other (`ACTIVITIES_BY_PRECEDENCE`). Editing ranks just under filming because it is the filming workflow's other half; the order only matters when two machines or two tabs overlap.

## Where a Recording Session ends

`recording_session.stopped_at` is its start plus the `fileTime` of its `recording-stopped` event: on the Session's own clock, and the same however often the event is replayed. A crashed Session is not stamped, because its `recording-crashed` event arrives when the recorder service next starts, which may be hours later. One with no `stopped_at` (crashed, or from before the column) counts to its last Clip's end; one still recording counts to now. None counts beyond 12 hours, so a Session whose stop was never heard can't fill a week.

## Writes are idempotent and private

The browser names each stretch with a UUID built from a random page id and a counter, sends it every 30 seconds while it is open and again when it closes (by `sendBeacon` when the page goes away), as ago-offsets that the server turns into timestamps with its own clock. The server upserts by id, only ever extending `ended_at`, so a re-send or a retry is harmless and a skewed Remote Box clock doesn't matter. Nothing is sent but the span and its Activity: no ids, titles or paths, and the table has no foreign keys, so no Commit, duplicate or Publish copies it.
