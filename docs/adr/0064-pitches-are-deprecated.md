---
status: accepted
supersedes-in-part: 0009-derive-pitch-state-from-deliverables
---

# Pitches are deprecated

Decided by Matt in the CVM channel on 2026-12-06, right after Beats were deprecated ([ADR 0062](0062-beats-are-deprecated.md)): "let's deprecate pitches too, removing them from the sidebar." Supersedes [ADR 0009](0009-derive-pitch-state-from-deliverables.md) in part: **Pitch State** is still derived from linked Deliverables, but the Pitch is no longer a surface the app offers.

CVM is being reoriented around two planning surfaces: the **Planning Diagram**, which plans a Course (its **Learning Goals**, their **Learning Goal Dependencies** and the Lessons that group them), and a Video's **Animatic** (its **Clip Mockups**), which plans each moment before filming. A Pitch sits outside both. It is packaging copy for a Standalone Video idea, kept in a separate triage list with its own sidebar entry, search group and page. With planning moving to the Diagram and the Animatic, that list is one more place to keep current and one more place an agent might start planning.

So Pitches are deprecated, and nothing is deleted.

What stays:

- Pitch data: the table, its rows, a Video's link to its Pitch, and the links between Deliverables and Pitches. No migration.
- The Pitch pages (`/pitches` and `/pitches/<id>`), reachable by direct URL, so bookmarks and pasted links keep working.
- `cvm pitch list`, `get` and `tree`, which read exactly as before and print nothing new.
- `cvm pitch create` and `update`. Each prints one deprecation warning on stderr, then behaves as before, with the same stdout and exit code, so existing scripts keep working while agents learn to stop using them.
- A Deliverable's linked Pitches, still shown on the Deliverables Calendar and still pickable in the Deliverable form, and the Post page's "Copy from Pitch", for Videos that already have one.

What goes:

- Every way into a Pitch from the app: the sidebar's Pitches entry and its add button, Pitch results in Global Search (Ctrl+K), the Video page's back button to a Pitch (a Pitch's Video now goes back to `/videos`, like any other Standalone Video), and the Deliverable card's Pitch badge as a link (it is now plain text).

## Considered

- **Deleting Pitches outright** (the table, the pages, the CLI noun). Rejected: Deliverables and Videos still link to them, and dropping a table is a contract migration with nothing to gain yet.
- **Removing only the sidebar entry.** Rejected: Ctrl+K and the back button would still lead into Pitches, and an agent reading the glossary or `cvm --help` would keep authoring them.
- **Refusing Pitch writes.** Rejected for now, as for Beats: a warning teaches the same thing without breaking a script mid-run.
