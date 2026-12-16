---
status: accepted
supersedes-in-part: 0059-commits-replace-course-versions ("The storage compromise": no branch table, no parent column)
---

# Branches and Change Requests

Decided in the Branches spec (#3022, Matt, 2026-12-03 and the 2026-12-16 grilling). It completes [ADR 0059](0059-commits-replace-course-versions.md)'s target model. Built from #3028 onwards; this ADR records the whole decision, and each ticket lands its part.

## The model

- A **Branch** is a row: a Course, a name, an owner, a state (`open`, `merged` or `deleted`), a head Commit and a Merge Base. Work happens on a Branch, in a Draft of its own.
- `main` is one Branch per Course, open forever, owned by nobody. **`main` has no Draft**: it is its head Commit, and it moves only by merging a **Change Request**.
- Commits form a graph. A Commit names its parents by position: 0 is the Commit before it on its Branch, and a merge Commit adds 1, the merged Branch's head.
- A Change Request is the only way a Branch reaches `main`. Anyone with Can Merge merges it, after a per-entity review diff against `main`.

## Decisions

- **`main` has no Draft.** Nothing reaches what gets Published without a reviewed Change Request. Today's Draft moves onto a Branch named `draft` (#3040).
- **A Merge always makes a merge Commit.** There is no fast-forward, so a merged Change Request is one Commit on `main` that can be reverted whole, and its Branch's own Commits stay in history.
- **Conflicts resolve on the Branch, never on `main`.** Update from main merges `main` into the Branch first; a Change Request with Conflicts against `main` is refused.
- **The merge rules are stricter than git.** Move against move, an insert whose Base neighbours the other side moved or archived, two inserts into one gap, an edit against an archive, and dependencies that loop only when combined are all Conflicts. A move plus an edit both apply, and text fields merge line by line.
- **Branch rows are never deleted.** Merging or deleting a Branch closes it and deletes its Draft. The name, the owner and the history stay, so the Edit Log and Active Time can still name it.
- **The Branch is explicit.** Every `cvm` write names it with `--branch`, and every app page carries it in the URL. Neither is ever remembered state.

## Storage (#3028)

Three tables and one column, added by migration 0081:

- `branch`, with a name unique among a Course's open Branches and `main` reserved for the ownerless Branch;
- `branch_editor`, the people an owner lets edit their Branch;
- `commit_parent`, keyed by (Commit, position);
- `commit.branch_id`, the Branch a Commit was made on or a Draft belongs to.

The migration gives every Course a `main` whose head is its newest Commit, puts every existing Commit and Draft on it, and chains each Course's Commits by creation time.

**The head and the parents are kept by triggers, not by the Commit code.** Three triggers (`BRANCH_TRIGGERS_SQL` in `packages/core/db/schema-branch-sql.ts`) give a new Course its `main`, put a row inserted with no Branch on `main`, and make each new Commit link its Branch's head as parent 0 and become the head. They run for every writer:

- the code already serving while the migration deploys, and Matt's local CVM on an older checkout;
- tests that seed Commits by hand.

So `main`'s head can be read from its Branch row everywhere (Publish's head check, Revert, `cvm commit list`) and never disagrees with the Commits. A merge Commit, when Change Requests land, inserts its second parent itself, after the trigger has written the first.

A Branch's head and Merge Base, and a Commit's parents, point at Commits without being inside one. So no copy path carries them, and the copy manifest ignores those foreign keys (`HISTORY_LINKS` in `version-copy-manifest.ts`).

## Alternatives

- **Moving the head in the Commit, Revert and Merge code.** This is more visible, but a writer from before Branches would leave the head behind while it is still serving. Hand-seeded tests would need a Branch row each.
- **Deriving the head from the newest Commit, as before.** This can't work once two Branches commit to the same Course.
