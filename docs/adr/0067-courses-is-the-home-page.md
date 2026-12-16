---
status: accepted
supersedes-in-part: 0064-pitches-are-deprecated
---

# Courses is the home page; the Deliverables, Pitches and Space Desk pages go

Decided by Matt on 2026-12-16, after a page audit of the sidebar.

- **Deliverables:** the calendar page and its page APIs are deleted. It was a manual, informational calendar nobody had touched in a month. `/` is now the Courses list, on both profiles. `cvm deliverable` and the three deliverable tables stay for now, because the stand-up sweep still reads them; they go in a later, destructive migration.
- **Pitches:** the `/pitches` pages, already out of the sidebar since ADR 0064, are deleted with their page APIs. `cvm pitch` and the pitch tables stay, as ADR 0064 says. A pasted `/pitches/<id>` link no longer opens a page.
- **Space Desk:** the sidebar button that woke the Spacedesk display is gone. The recorder still wakes it before filming a Short (ADR 0043).
- **Archived Courses:** folded into the Courses list as a filter (`/?show=archived`). The old `/archived-courses` URL redirects there.

## The second step: `cvm deliverable` goes, its tables are archived

Once the stand-up sweep stopped reading Deliverables, `cvm deliverable` and its service were removed, and the three deliverable tables (`deliverable`, `deliverable_course`, `deliverable_pitch`) left the schema. Matt asked that the data stay recoverable, so the migration renames them to `..._archive` tables (outside `schema.ts`, read by nothing) rather than dropping them; renaming them back restores them. **Pitch State** went with them: it was worked out from a Pitch's linked Deliverables, so `cvm pitch list --state` and the `state` on `cvm pitch` output are gone. This supersedes ADR 0022 (Deliverables are agent-writable).

## Considered

- **A `/courses` route with `/` redirecting to it.** Rejected: one more hop for every bookmark, and `/` already was the home page.
- **Dropping the deliverable tables in the same change.** Rejected: a destructive migration lands on its own, after what reads it has stopped.
- **Dropping the deliverable tables in the second step.** Rejected by Matt: the rows would come back only from a deploy backup. An archive table keeps them one rename away.
