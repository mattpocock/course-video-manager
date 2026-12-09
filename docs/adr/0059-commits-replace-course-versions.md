---
status: accepted
supersedes-in-part: 0018-db-only-courses, 0006-publishing-todo-lessons
---

# Commits replace CourseVersions

A **CourseVersion** covered two different things: the one mutable Draft, and every frozen snapshot a Publish left behind. Publish welded two acts together: **Submit** froze the Draft into a Pending Version and cloned a fresh Draft, then the release rendered, uploaded and Promoted or Discarded it. So the author could not record a good state without releasing it, a failed release threw the frozen snapshot away, and every Submit gave every Section, Lesson and Video a new id, stranding whatever the author, an agent, a Sidecar Job or an open tab held. Branching (contributors in Branches, reviewed through Change Requests) needs an explicit, immutable unit to merge, diff and review. Spec #2819 is the plan; this records the decision.

## The model

- A **Commit** is an immutable, named snapshot of a Course, with a parent Commit. Committing records a snapshot and releases nothing. **Commit** replaces **Submit**.
- The **Draft** is the Course's one mutable working copy. It is not a kind of Commit, and Committing does not replace it.
- A **Branch** is a name, a head Commit and a Draft. In this phase every Course has exactly one, its **Main Branch**, which keeps the author's Draft. There is no branch table: the Main Branch is derived from the Course's Draft and its newest Commit.
- **Publish** releases the Main Branch's head Commit and produces a **Bundle**. It only moves forward: an older Commit is never Published. Undoing a release is a **Revert**, a new Commit that undoes one chosen Commit, which is then Published as usual.
- Pending, Promote and Discard collapse into a Commit's **Publish Status**: none, in progress, landed or failed. A failed Publish leaves its Commit in place and deletes nothing.

"Ref" is not a word here: the code type is `Branch`, and "Ref" is on its _Avoid_ list, so code and glossary say the same thing.

## Why a Commit is copied from the Draft

Submit froze the Draft's own rows and cloned new ones for the next Draft. Commit inverts that: it copies the Draft's tree (plus what the copy manifest keeps archived) into a new immutable row set, and the Draft keeps its rows, its ids, its Revs and its archived rows. Nothing anyone holds goes stale at a Commit, which ends the stranded-write problem `docs/DRAFT_GUARD.md` describes at its source rather than catching it after the fact. Splitting the Draft from the Commits needs this direction: the frozen thing is the copy, and the thing people are editing stays put.

## The storage compromise

Until a Branch owns its Draft, the Draft and the Commits share the course version table, and its owner key stays on Sections. The code still types them apart: `Draft` and `Commit` are distinct types over the same row (`packages/core/services/commit.ts`), and no code calls the Draft a Commit. A Commit's parent is the Course's previous Commit by creation time; no parent column is added. New lifecycle values (`committed`, `publish_failed`) ride the existing plain-text column, and `pending` keeps its spelling so the one-Publish-in-progress partial unique index holds unchanged. One mapping in the Commit module turns stored values into Publish Status.

The alternative was a new owner term, such as "Tree", for the rows a Draft or a Commit holds. It adds a word to the language for a compromise that later phases remove.

## The rename: expand, migrate, contract

The code rename is wide (about 140 files), so it lands in steps that each keep `main` green. **Expand** adds the new names beside the old: the `Draft`, `Commit` and `Branch` types, the Commit-language service methods, the Draft guard's `requireDraft…` entry points, the tagged errors (decoded under both tags over the RPC wire and in the CLI's exit codes), the `/rpc/commit` routes, and `cvm commit list|get`. **Migrate** moves call sites in batches by blast radius. **Contract** deletes the old names and adds a check that keeps `CourseVersion` out of code. Each glossary change lands in the PR that changes the matching code.

## The one exception to additive-only migrations

The database rename is last, and it is one migration: the course version table becomes the commit table, the owner key on Sections becomes the commit key, the lifecycle column becomes `state` with `pending` remapped to `publishing`, and the previous-version pointer columns are renamed. It breaks any older local app or Sidecar until it pulls, so Matt merges it at a quiet moment. It is the one recorded exception to [ADR 0026](0026-migrations-applied-by-hand.md)'s additive-only rule; every earlier step carries no migration.

Migration 0064 carries it (#2832). The table is `commit`, its lifecycle column `state` (`draft`, `committed`, `publishing`, `published`, `publish_failed`), the owner key `commit_id` (on Sections and Learning Goals), and the pointers `previous_commit_section_id` and `previous_commit_lesson_id`. The Draft is still a row of the commit table, in state `draft`, until the branching phase moves it onto its Branch. From then on `local/no-course-version` checks strings too, so the old names stay out of SQL as well.

## What this supersedes

- [ADR 0018](0018-db-only-courses.md) describes the changelog as a history of Published Versions. The changelog becomes a diff of two Commits, listing Commits with their Publish Status. The rest of 0018 stands.
- [ADR 0006](0006-publishing-todo-lessons.md)'s "Lineage, not path" rule follows the previous-version pointers (`previousVersionLessonId`). That is replaced by **Lineage matching**: the changelog matches Sections, Lessons and Videos across any two Commits by Lineage, which no longer assumes the two are adjacent. The pointers stay written for now, because stale-id resolution still reads them for ids from before this change.

## The target model (later phases)

- The Main Branch ends up with no Draft and moves only by merged **Change Requests**. Each Branch has its own Draft; contributors work in Branches.
- Commits gain explicit parent Commits, forming a DAG, so a **Merge Base** is computed.
- A **Merge** is 3-way per field over the Merge Base, matched by Lineage, and produces a merge Commit or **Conflicts**. It is stricter than git: an insert whose Base neighbours the other side moved or archived, two inserts into the same gap, and move against move are Conflicts; a move plus an edit both apply; text fields merge line by line. Uncommitted Draft changes block merging a Change Request.
- Only the Main Branch's head Commit is Published, by an **Approver**. Revert of any Commit runs on the Merge engine (Base = the reverted Commit, theirs = its parent).
