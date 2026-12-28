# The Draft guard

The detail behind "A write to anything the Draft or a Commit owns goes through
the Draft guard" in [`CODING_STANDARDS.md`](../CODING_STANDARDS.md).

A Section, a Lesson, a Video and everything hanging off them belong to the
Draft or to a Commit, and only the Draft accepts writes: a Commit, whatever its
Publish Status, is immutable. `packages/core/services/draft-guard.server.ts` is the single
place that decides this. Every DB write entry point resolves its target's owning
Draft or Commit through the `requireDraftFor…` that matches the noun it is
writing, and fails with a typed `NotDraftError` when the owner is not the
Draft. The guard reads `commitState` with a `SELECT … FOR UPDATE`, so it is
only race-safe inside the SAME transaction as the write it protects.

**A NEW NOUN INHERITS THE GUARD FROM WHAT IT HANGS OFF.** If a row points at a
Video, a Clip or a Section, then the Draft or a Commit owns it too, however far
from the Course the noun feels while you are building it. Add its
`requireDraftFor<Noun>` beside the others and call it from every write —
create, update, move and archive alike.

The guard's second job is the one that gets missed: it is the only thing that
catches a **stranded write**, a write that names a row outside the Draft,
succeeds, and lands where nobody is looking. A Commit copies every Video under
a new id, and that id resolves, names a real Video with the right title, and
would take writes without the guard.

What the omission costs, from this repo: Clip Mockups (and the dividers that
grouped them then) were left outside the closure on purpose, on the reasoning that a Clip Mockup is
pre-filming authoring data and sits outside the published write-closure. A
Version copy then gave one course a set of Draft Videos. Half an hour later an
authoring run wrote 190 Clip Mockups across six of those Videos — onto the
`v0.0.1` rows, a **published** Version — and ten hours after that a second run
wrote 57 Chapters onto eleven of them the same way. Every one of those ~250
writes succeeded and returned a row. The author opened the Animatic on the
Draft, which is the Version the app shows, and saw no Chapters and no Chapter
controls at all, because those controls hide themselves when a Video has none.
`requireDraftForVideo` would have refused the first write of the first
run and the whole thing would have stopped there. The write-closure reasoning
was sound; it just did not account for a stranded write.

A noun survives review without a guard only when neither the Draft nor a
Commit owns it — a standalone or pitch-bound Video belongs to neither, and the guard
already passes for that case rather than needing to be skipped. "This noun is
not part of the published artifact" is not the test; "no row above this one
reaches the Draft or a Commit" is.

The one deliberate exception is the one-off path migration to root-relative
paths (`packages/core/services/storage-path-migration.server.ts`, [ADR 0040](https://github.com/mattpocock/personal-wiki/issues/1018)),
which Matt runs by hand. It rewrites the Footage path on every Clip, Published
Versions' included, with plain UPDATEs: a frozen Version names the same files
as its Draft, and the rewrite changes no Export Hash, so nothing a frozen
Version shows changes. It is a script, not an entry point, and nothing else
may take this route.

## The stale-write guard runs after it

A save of a Section, Lesson, Video, Chapter, Clip Mockup or Pitch
also carries the **Rev** its writer last saw (GLOSSARY, "Concurrent edits").
`bumpRev` in `packages/core/services/stale-write-guard.server.ts` bumps the
row's Rev and returns the new one, or fails with `StaleWriteError` when the
Rev has moved on. A writer that never loaded the row (a Sidecar Job, the Clip
Mockup daemon) passes `"unchecked"`: it bumps without checking. A missing row
passes through, as it does here.

Call it AFTER the matching `requireDraftFor…`, in the SAME transaction
as the write. The Draft guard locks the version row and the bump locks the
entity row, so every write takes the two locks in the same order and none
deadlock; and a write that fails rolls its bump back.

## Every guarded write records an Edit

A write the guard lets through also appends one Edit to the Edit Log, through
`recordEdit` in `packages/core/services/edit-log.server.ts`, in the same
transaction: after the write for a create (so the row can be read for its
Lineage and Course), before it for a hard delete. A write made of several
smaller writes wraps them in `asOneEdit`, so its parts record nothing and the
whole act records one Edit per entity. A reorder records a `move` for the
entity the caller says it moved, or, from a drag that does not say, for those
outside the longest run that kept its order.

Writes outside the Draft record Edits the same way: Courses, Pitches,
Diagrams, Thumbnails, standalone Videos and Shorts, Video Files (recorded
through `recordVideoFileEdit` once the file is on disk) and the planning
diagram. `apps/local/app/cli/cli-edit-log-coverage.test.ts` names every RPC
route as a write, an unrecorded identity write, or a read, and calls each
write to prove it appends an Edit; a new route fails it until it is named.

## Branches

Every Draft belongs to a Branch (#3029), and `main` has none (#3040): its
head moves only when a Change Request merges. The guard asks `authorize` for
`branch.edit` on the Draft's Branch (its owner, its Branch Editors, Admins).
A row on `main`, a Draft left on `main` by an older writer, or a Draft on a
closed Branch is refused with `BranchRefusedError` (`main-read-only`,
`closed`). A request through the remote app that names no Branch runs with an
unnamed Target Branch, and any Course write is refused with `branch-required`,
listing the Course's open Branches (`cvm` exits 3). When the request names a
Target Branch
(`cvm --branch <name>`, the `x-cvm-branch` header), a row outside that Branch's
Draft fails with `OffTargetBranchError`, even another Draft's: a write to the
wrong Branch is a stranded write too. The remote app then swaps each id in the
request for the row of the same Lineage on the Target Branch
(`branch-redirect.server.ts`) and runs it again, noting each swap; a row with
no such Lineage is refused. A closed Branch, or a name no open Branch has,
fails with `BranchRefusedError`.
