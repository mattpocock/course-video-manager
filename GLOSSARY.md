# Course Video Manager

A tool for authoring courses as structured collections of sections, lessons, and videos, and for publishing them as immutable releases of finished videos plus a description of the course.

## Language

### Course structure

**Course**:
A structured collection of Commits, Sections, Lessons and Videos.
_Avoid_: Repo, Project

**Course Role**:
What a **Course**'s filming is for: **revenue** (it earns money, as a paid course or cohort does; counted as "paid"), **audience** (it grows the audience with free material; counted as "free") or **internal** (neither: pitches, demos, tests). It belongs to the Course, not to its Draft or a Commit, and is never Published. A Course with no role is **unclassified**: none is ever guessed. `cvm footage stats` splits **Finished Minutes** by it. A **Video** in a Lesson takes its Course's role; a standalone Video counts as audience, and a **Pitch**'s Video as internal.
_Avoid_: Course type, Course kind, Category, Paid/Free flag

**Finished Minutes**:
How much live **Footage** a span of days holds, counted exactly as the sidebar's footage stats count it: only Clips the video editor filmed (Clip Origin `video-editor`), not archived and not **Effect Clips**, on a standalone Video or a Video of the **Draft**; each stretch of Footage once, dated by its earliest copy; days starting at local midnight.
_Avoid_: Filmed minutes, Raw minutes, Footage time

**Section**:
An ordered group of Lessons within a Draft or Commit.
_Avoid_: Module, Unit

**Lesson**:
A single learning unit within a Section.
_Avoid_: Exercise, Tutorial, Step

**Learning Goal**:
One thing a learner should come away knowing from a **Course**, written before its Lessons are planned. It may belong to one **Lesson**, and takes its **Section** from that Lesson; a goal with no Lesson has no Section. Archiving a Lesson frees its goals. Every **Chapter** of an unfilmed Video should serve at least one Learning Goal. A Chapter may serve any goal of its Course.
_Avoid_: Objective, Outcome

**Lesson Priority**:
How important a **Lesson** is: P1, P2 or P3, lower first. A Lesson with **Learning Goals** takes the priority of its most important goal, and can't be set by hand; only a Lesson with no goals has its own, set by hand (P2 unless changed). Its goals are the ones in it on the Branch or Commit being read. The **Placeholder Floor** cuts on it.
_Avoid_: Lesson rank, Override priority

### Commits and the Draft

**Commit**:
An immutable snapshot of a **Course**'s Sections, Lessons and Videos, made on a **Branch**, with a parent Commit: the Branch's head when it was made. The Course's first Commit has none. Each Commit has a **Publish Status**, and records the **User** who made it: the **Acting User** of the Commit, Revert or Publish. Every Commit made before Users is `matt`'s, marked backfilled.
As a verb, to Commit is to record the **Draft** as a new Commit with a **Commit Message**. The Commit is a copy; the Draft stays put, with its ids and its Revs, and releases nothing.
_Avoid_: Snapshot, Revision, Checkpoint, CourseVersion, Version

**Commit Message**:
What a **Commit** says about itself, as in git: one text whose first line is its summary and whose other lines, if any, say more. The summary names the Commit wherever Commits are listed, beside its **Short id**, and is a Published Commit's release name. Two Commits of a Course, and so two releases, may share a summary.
_Avoid_: Commit name, Commit description, Title

**Short id**:
The first 7 characters of a **Commit**'s id, as git shows a short SHA; nothing is stored for it. It tells Commits apart wherever they are shown: the **Branch Bar**'s head, the Commit lists, a **Change Request**'s **Merge Commit** and Publish. Anywhere a Commit id is taken (`--commit`, `cvm commit get`, `cvm commit revert`, the course page's `?versionId=`), the short id or any longer prefix of at least 4 characters works, so long as only one Commit starts with it; a prefix more than one Commit starts with is refused, asking for more characters.
_Avoid_: Hash, SHA

**Draft**:
A **Branch**'s one mutable working copy, and the only thing that accepts writes. It is never a Commit. Each Branch but the **Main Branch** has its own; main has none, so every write names a Branch other than main.
_Avoid_: Working tree, Workspace, Draft Version, Current version, Working version

**Branch**:
A Course's line of **Commits** with its own **Draft**: a name, an owner, a state (open, merged or deleted) and a head Commit, its newest, which each Commit made on it moves forward. Any **Member** may create one from the **Main Branch**'s head: its Draft is a copy of that Commit, every row keeping its **Lineage**, and that Commit is its **Merge Base**. Whoever creates it owns it. Its owner, its **Branch Editors** and **Admins** edit and Commit it; its owner and Admins delete it, rename it and manage its Branch Editors. A name is unique among a Course's open Branches, and `main` is reserved; renaming changes only the name (its Commits, Change Request and history are held by the Branch, not its name), and main is never renamed. A Branch is never deleted: closing one keeps its name, owner and history, and drops its Draft; a closed Branch takes no writes. Creating, renaming, deleting and changing its Branch Editors each record an **Edit**. Each Course's **Branches page** lists its open Branches, each with its owner, Branch Editors, **Uncommitted changes**, Commits ahead of main and whether main has moved, then its closed ones with who closed them and when.
_Avoid_: Ref, Fork, Stream

**Target Branch**:
The **Branch** a request names, `cvm --branch <name>`, or the `branch` parameter of an app page's URL: given on every request and never remembered. Its writes land on that Branch's **Draft** and its reads read it; an id from another Branch is written as the row of the same **Lineage** on the Target Branch (the CLI), or refused (the app), and a row with no such Lineage there is refused. Without one, reads read the **Main Branch**.
_Avoid_: Current branch, Checked-out branch

**Branch Editor**:
A **User** a **Branch**'s owner (or an **Admin**) lets edit and Commit that Branch as the owner does. An **Agent** acts as its owner's Branch Editor. `cvm branch editor` manages them.
_Avoid_: Collaborator, Branch member

**Merge Base**:
The **Commit** a **Branch** forked from or last merged in: the **Main Branch**'s head when the Branch was created, and main's head again after each **Update from main**.
_Avoid_: Fork point

**Merge**:
Combining two trees of a Course, "ours" and "theirs", against the **Merge Base** they share, entity by entity and field by field, matched by **Lineage**. A field one side changed takes that side's value; a field both changed the same way takes it once. Position (parent and order) is one field, so a move on one side and an edit on the other both apply. Text fields merge line by line, so edits to different lines both apply. An entity one side added is added, and one a side archived while the other left it alone is archived. A row with no Lineage merges as one field of its owner. Anything else is a **Conflict**.
_Avoid_: Rebase, Sync

**Conflict**:
A change a **Merge** can't settle by itself, recorded on the **Branch** it merges into with the Base, ours and theirs values, by one of its rules: a field both sides changed differently (field), the same lines of a text field (text), a move against a move (move), an insert beside an entity the other side moved or archived (neighbour), inserts from both sides into the same gap (gap), an archive against a change (archive), a row whose parent the other side archived (parent), a dependency whose end the other side archived (end), or dependencies that loop only when combined (cycle). Until it is resolved the Branch's **Draft** holds ours, an insert from main held out. `cvm conflict list --branch <name>` lists them; `cvm conflict resolve <id> --take ours|theirs`, or `--value <json>` for a field, text or position, resolves one on the Branch, never on main, recording an Edit; so does the Conflicts view (`/courses/<id>/conflicts?branch=<name>`). A resolution that would close a loop or share an order is refused. While any is unresolved the Branch refuses to Commit; the Commit after the last is the **Merge Commit**.
_Avoid_: Merge conflict, Clash

**Merge Commit**:
A **Commit** with two parents: its **Branch**'s head, then the **Main Branch**'s head it merged in. Every **Merge** makes one, even when only one side changed; a Merge with **Conflicts** makes it at the first Commit after they are all resolved.
_Avoid_: Sync commit

**Update from main**:
A **Merge** of the **Main Branch**'s head into a **Branch**: `cvm branch update --branch <name>`. It refuses while the Branch has **Uncommitted changes**, when main's head is already its **Merge Base**, or while an earlier one's **Conflicts** are unresolved. It writes the merged tree to the Branch's **Draft**, recording Edits. With no Conflict it Commits that as a **Merge Commit** named "Update <branch> from main" and moves the Merge Base to main's head; with Conflicts it records them and leaves the Merge Commit, and the move, to the Branch's next Commit.
_Avoid_: Pull, Rebase, Sync

**Change Request**:
A **Member**'s request that a **Branch**'s Commits land on the **Main Branch**: a title, a description, an author and a state (open, merged or closed). A Branch has at most one open. Any Member may open one for a Branch other than main; its author or an **Admin** closes it without merging. A **User** with **Can Merge** merges it, but an **Agent** only where its Course's **Agents may merge Change Requests** is on, with a note of where a Person approved it: one **Merge Commit** on main whose parents are main's head, then the Branch's head, carrying the Branch's tree merged with main's. The merge is refused while the Branch has **Uncommitted changes** or unresolved **Conflicts**, or when main's head conflicts with it; the author runs **Update from main** first. Merging closes the Branch as merged and drops its **Draft**; its Footage stays on disk. Opening, closing and merging each record an **Edit**. `cvm change-request` opens, lists, diffs, merges and closes them; its page (`/courses/<id>/change-requests/<id>`) shows the **Tree Diff** of main's head against the Branch's head and the merged order, and the **Branches page** links each Branch to its own.
_Avoid_: Pull Request, PR, Merge Request

**Agents may merge Change Requests**:
A Course's own setting, off by default, that an **Admin** sets as a Person (`cvm course set --agents-may-merge on|off`, or on the Members page). Off, no **Agent** merges a **Change Request** or Publishes on the Course, whatever its owner's rights. On, an Agent whose owner holds **Can Merge** merges one, passing an approval note (where a Person with Can Merge approved it, such as a board message) that its merge **Edit** keeps; one whose owner holds **Can Publish** Publishes. It narrows "an Agent acts with its owner's rights" for these two acts alone.
_Avoid_: auto-merge, agent approval

**Tree Diff**:
What differs between two trees of a Course, a **Draft** or a **Commit** each, entity by entity, matched by **Lineage**. Each **Section**, **Lesson**, **Video**, **Learning Goal**, **Clip**, **Chapter**, **Clip Mockup** and **Thumbnail** is added, archived, moved (to another parent, or among its siblings) or changed, with the names of the fields that changed; one can be both moved and changed. An archived row counts as absent, as does one inside an archived entity, since a Commit copies neither; restoring one is an add. A row with no Lineage (a Clip's Layers, Overlays, Transcript Words, Web Links and agent session entries, a Video's Clip Mockup Comments) is one field of its owner. **Learning Goal Dependencies** and Chapter–goal links are added or removed by their Lineage pair, and count only while both ends are in the Course. An entity added or archived inside one added or archived the same way is part of that one change. Ids, Revs and timestamps never count, so an edit undone is no change. `cvm branch diff` prints a **Branch**'s head against the **Main Branch**'s head.
_Avoid_: Changeset, Delta

**Uncommitted changes**:
How many entities and relations a **Branch**'s **Draft** differs in from its head **Commit**, by **Tree Diff**: one moved and changed counts once. `cvm branch status` prints it, with the Branch's Commits ahead of the **Main Branch** (on its head, not on main's) and whether main's head is still its **Merge Base**.
_Avoid_: Dirty count, Pending changes

**Branch Bar**:
The strip on every page that edits a Course (the course page, the Video Editor, the **Diagram** and the teleprompter) naming where its edits land: Course · **Branch** and its head Commit's **Short id** · "N **uncommitted changes**" · Commit, blocked while the Branch has unresolved **Conflicts** · the Commits ahead of main, with Open **Change Request**, or a link to the Branch's open Change Request · a switcher to the same page on another Branch, keeping the **Video** by **Lineage** where that Branch has it. A Course page names its Branch in its URL (`?branch=<name>`); a Video page reads it from the Video's row. With no Branch, or `?branch=main`, it shows the **Main Branch**'s head **Commit**, read-only, in amber.
_Avoid_: Branch header, Branch indicator

**Main Branch**:
A Course's **Branch** named `main`, open forever and owned by nobody. It has no **Draft**: it is read-only, and its head moves only when a **Change Request** merges (or nothing while none has).
_Avoid_: Trunk, Master, Default branch

**Lineage**:
What makes a **Section**, **Lesson**, **Video**, **Learning Goal**, **Clip**, **Chapter**, **Clip Mockup** or **Thumbnail** "the same one" across Commits and the **Draft**, even though each has its own copy. A Commit and a **Revert** keep it; every other copy (Duplicate Course, a copied Video, a split) makes a new one. The **Diagram Layout** is keyed by it, so a goal a Revert restores is drawn where its Lineage was last placed, and a YouTube upload queued before it sends the restored Thumbnail of the same Lineage.
_Avoid_: Stable id, Original id

**Publish**:
Releasing the **Main Branch**'s head **Commit**: render and upload its Videos, then land the receipt. Only the head can be Published, so a release only moves forward. main has no Draft, so there is nothing to Commit first: a change reaches a release by merging its Change Request.
_Avoid_: Deploy, Push, Rollback

**Revert**:
A new **Commit** that undoes one chosen Commit's changes and keeps everything after it. Any Commit in the **Main Branch**'s history can be reverted: a merged **Change Request**'s **Merge Commit** (undoing the whole Change Request) or one Commit from inside it. It is a **Merge** with the reverted Commit as **Merge Base**, `main`'s head as ours and the reverted Commit's first parent as theirs, put on a new **Branch** `revert-<first 8 characters of its id>` owned by the **Acting User**, as a Commit whose **Commit Message** names the reverted one, with a Change Request opened for it. Any **Member** may revert; `main` moves only when someone with **Can Merge** merges that Change Request. **Conflicts** with later Commits wait on the revert Branch and are resolved like any other. What the reverted Commit added is archived, never hard-deleted, and archived Clips and Clip Mockup comments are kept. A Revert can itself be reverted. To undo a release, Revert, merge, then Publish the new head.
_Avoid_: Rollback, Restore, Undo

**Publish Status**:
The outcome of a **Commit**'s latest **Publish**: none, in progress, landed or failed. A Course has at most one Publish in progress. A failed Publish deletes nothing: the Commit stays, and can be Published again while it is the head. A Publish cut off mid-run is reconciled against the receipt: landed if the receipt names the Commit, failed if it doesn't, and left in progress if the receipt can't be read. Not the **Lesson Publish Status**.
_Avoid_: Pending, Promote, Discard, Commit state

**Published Commit**:
A **Commit** whose Publish Status is landed.
_Avoid_: Published Version, Released version

**Bundle**:
What a **Publish** of a **Commit** produces: one immutable release holding every shipping Video and a description of the course.
_Avoid_: Asset folder, Release folder, Blob pool

**Publish Readiness**:
The answer to "what stands between this Course and shipping?": the outstanding work on the Lessons that would ship in full, including each of their **Videos** that still has active **Clip Mockups**. A **Publish** refuses while any such Video remains.
_Avoid_: Readiness check, Blockers

**Lesson Publish Status**:
What a **Publish** does with one **Lesson**: ships it in full, ships it as a **Placeholder Lesson**, or withholds it. Not the Commit's **Publish Status**.
_Avoid_: Publish Fate, Lesson state, Effective lesson

**Placeholder Lesson**:
A **Lesson** in a release with a title and nothing else, so learners can see what is coming before it is filmed.
_Avoid_: Coming Soon Lesson, Stub lesson, Ghost Lesson, Empty lesson

**Text Lesson**:
A **Lesson** that is written, not filmed: its Video has an article and no Clips.
_Avoid_: Article lesson, Video-less lesson

**Optional Lesson**:
A **Lesson** a learner may skip and still finish the Course.
_Avoid_: Bonus lesson, Extra, Elective

**Placeholder Floor**:
The author's choice, for one Publish, of how far down the **Lesson Priorities** unfinished Lessons are announced as **Placeholder Lessons**.
_Avoid_: Priority cutoff, Announce level, Publish depth, Preview mode

**Autofill**:
A pass that writes every missing description and missing **Chapters** for the Videos about to ship, with no review step.
_Avoid_: Generate, Suggest, Auto-publish, Batch generate

### Concurrent edits

**Rev**:
A count of the saves a Section, Lesson, Video, Chapter, Clip Mockup, Pitch or **Planning Diagram** has taken. Every save bumps it and carries the Rev its writer last saw. A write no person or agent makes from a loaded row (a Sidecar Job, a storage move) bumps it without carrying one, so it never fails on it. A move, reorder or archive is not a save, and leaves it alone. A copy starts again at 0.
_Avoid_: Version, Revision

**Stale Write**:
A save carrying a Rev the row has moved past, because something else saved the row since the writer loaded it. It is refused and writes nothing, rather than overwriting the other save.
_Avoid_: Conflict, Lost update

### Authoring lifecycle

**Lesson Authoring Status**:
Whether the author considers a **Lesson** todo or done.
_Avoid_: TODO flag, Completion

**Marked Ready** / **Marked TODO**:
The changelog groups for Lessons whose **Lesson Authoring Status** changed between two **Commits**, matched by **Lineage**.
_Avoid_: Completed, Reopened

### Video and clips

**Video**:
A container of clips and chapters that represents a single producible video output.
_Avoid_: Recording

**Standalone Video**:
A Video that belongs to no Lesson. Every Short is one.
_Avoid_: Orphan video, Unlinked video

**Video Format**:
Whether a **Video** is a Landscape (horizontal, long-form; the default) or a Short (vertical, posted to YouTube Shorts and TikTok).
_Avoid_: Standard (the old name for Landscape), TikTok (the platform, never the name for a Short)

**Free Video**:
A **Video** of a Course that is released free, on YouTube and the AI Hero site, while the rest of the Course is paid. It is only a flag, off by default: nothing is published, uploaded or synced differently because of it. It is a field of the Course tree, set on a **Branch** (`cvm video update --free on|off`, or Mark as Free in the Video's menu on the course page), and carried by **Commit**, **Merge**, **Tree Diff** and Duplicate Course; a copied Video starts paid. Once any Video in a Course is free, the course page shows the Course's **free share**: the Free Videos' minutes over all its Videos' minutes, counted from their Clips as the page's total is. Not the **Course Role**, which says what a whole Course's filming is for.
_Avoid_: Public video, Preview, Sample, Unlocked

**Clip**:
A segment of **Footage** within a Video, from a start time to an end time. A Clip is what was filmed; a **Clip Mockup** is what was planned.
_Avoid_: Segment, Cut, Take

**Clip Origin**:
How a **Clip** came to exist: filmed in the video editor, created by the CLI, or copied. Only filmed Clips count as new footage.
_Avoid_: Clip Source, Recorder

**Footage**:
A raw source video file, such as a camera capture or a screen recording, before it is cut into **Clips**.
_Avoid_: Raw footage, Source video

**Imported Footage**:
**Footage** CVM did not film, brought in from a file or from YouTube.
_Avoid_: External footage, Uploaded footage

**Synced Footage Set**:
**Imported Footage** files of one recording, such as an interview, put on one clock. It is used or unused as a whole, and it holds only Imported Footage, never a **Recording Session**.
_Avoid_: Synced Set, Multi-track, Track set, Footage group

**Composed Footage**:
The one file in a **Synced Footage Set** that shows and sounds like every **Speaker** together. Its clock is the set's clock.
_Avoid_: Reference, Master, Mix, Program, Cloud recording

**Speaker**:
A person seen and heard in a **Synced Footage Set**, such as Matt or a guest.
_Avoid_: Participant, Guest (alone), Track

**Speaker Footage**:
A file in a **Synced Footage Set** that shows and sounds like one **Speaker** alone. A Speaker who leaves and rejoins has more than one.
_Avoid_: Local recording, Iso track, Track

**Footage Sync Offset**:
The seconds from a **Synced Footage Set**'s clock (its **Composed Footage**) to one of its **Speaker Footage** files' own time. It belongs to the file, not to the **Speaker**.
_Avoid_: Sync Offset (alone), Offset, Mic Offset

**Chapter**:
A named divider in a Video that groups the Clips filmed under it and the Clip Mockups planned for it. Maps one to one to YouTube chapters.
_Avoid_: Clip group, Divider, Marker, Section, Clip Mockup Chapter, Beat

**Video Post**:
A record of a **Video** being posted to an external platform: which platform, where, and when.

**Writer Chat**:
The conversation with the writer for one field of a **Video** (its Lesson Body, its SEO description, …) in one writing mode, kept on the Video.
_Avoid_: Messages, Conversation (unqualified), Chat history

**YouTube Draft**:
The title and description written for a **Video** on its YouTube page, kept on the Video and saved as they are typed, until the upload sends them.
_Avoid_: Post draft, Stored title

**Take**:
One stretch of speech the **Recorder** hears that is long enough to become a **Clip**.
_Avoid_: Speech part, Sound detection

**Clip Web Link**:
A web page that was on screen while a **Clip** was recorded.
_Avoid_: Link, Clip URL

**Transcript**:
The ordered text of a **Video**: its **Clips** and **Chapters** together, in timeline order. Filmed words only: a **Clip Mockup**'s line is not part of it. `cvm video transcript --with-clip-mockups` adds each active Clip Mockup's line in its timeline place, and the Article Writer reads that same one stream.
_Avoid_: Clip text, Joined clips, Caption

**Video File**:
A file attached to a **Video** as supporting material for writing its article, such as code samples or notes.
_Avoid_: Attachment, Asset

### On-screen sessions

**Agent Session**:
A Claude Code session that was on screen while **Clips** were filmed.
_Avoid_: Session, Conversation

**Agent Session Entry**:
One thing an **Agent Session** showed on screen, such as a prompt or a reply, tied to the moment in a **Clip** it appeared.
_Avoid_: Message, Event, Line

### Video planning

**Clip Mockup**:
One still image and one spoken line planned for a moment of a **Video**, decided before filming: a placeholder in the Video's timeline for the **Clip** to be filmed in its place. It shares one order with the Video's Clips and **Chapters**, and its Chapter is the one above it.
_Avoid_: Clip, Beat, Storyboard, Frame, Mockup (unqualified), Slide, Shot

**Animatic**:
A **Video** watched in the video editor with its **Clip Mockups** in place among its **Clips** and **Chapters**: a timed preview of the Video before it is filmed. It is a way of viewing them, not a record or a page of its own.
_Avoid_: Preview, Mock video, Rough cut, Storyboard

**Clear Animatic**:
Archiving every active **Clip Mockup** of a **Video** once it is filmed. Its **Chapters** and **Clips** stay as they are. It is not a **Purge**.
_Avoid_: Delete mockups, Reset Animatic

**Clip Mockup Comment**:
A note the author pins to a **Clip Mockup** or a **Chapter**.
_Avoid_: Note, Annotation, Feedback, Review comment

**Setup Instructions**:
The hand-written checklist of things for the author, or whoever is filming, to do before filming a **Video**, pinned at the top of the teleprompter. Internal: never published.
_Avoid_: Script, Prep notes, Checklist (unqualified)

**Old Script**:
A **Video**'s Script from before **Setup Instructions**, kept as read-only text under them. It can't be edited, and feeds nothing: not the teleprompter, not a **Suggestion**, not the writer.
_Avoid_: Script (for anything that can still be written), Setup Instructions

**Section Workbench**:
The authoring view of a single **Section**.
_Avoid_: Section page, Lesson page, Section editor

### Video warnings

**Video Warning**:
An authoring problem on a **Video**, worked out from its clips and chapters.
_Avoid_: Lint warning, Lint error, Danger, Authoring issue

**Missing Chapters**:
The Video Warning raised when a **Video**'s first **Clip** or **Clip Mockup** sits above every **Chapter**.
_Avoid_: Missing Opening Chapter, No intro chapter

**Chapter Warning**:
A planning reminder: a **Chapter** of an unfilmed Video (one with no active Clips) that serves no **Learning Goal**. It never blocks a Publish.
_Avoid_: Lint warning, Publish blocker

**Chapter Goal Flag**:
A planning reminder: a **Chapter** serves a **Learning Goal** that is in no Lesson, or in another Lesson than its Video's. The link is kept; it is flagged in amber, never refused, and never blocks a Publish.
_Avoid_: Cross-Section error, Invalid link

**Learning Goal Warning**:
A planning reminder: a **Learning Goal** that no **Chapter** anywhere in its Course serves, raised only in a Section with at least one unfilmed Video. It never blocks a Publish.
_Avoid_: Lint warning, Publish blocker

### Video export and hashing

**Export Hash**:
A fingerprint of everything that decides how a Video is rendered, its **Clip Mockups** included. When it changes, the Video needs a new export.
_Avoid_: Content hash, Video hash

**Short Export Hash**:
The **Export Hash** of a Short, widened to cover its captions.
_Avoid_: Caption hash, Vertical hash

**Exported Video**:
A rendered video file for a Video's current **Export Hash**, checked to be full length. A Video has one, in whatever state it is in: its filmed **Clips** and its **Clip Mockups** in timeline order, each Clip Mockup as its frame held for its voice. It can't be made while any Clip Mockup is unvoiced.
_Avoid_: Finished video, Output video, Exported Animatic (retired: there is one Export)

**Unexported Video**:
A **Video** with no **Exported Video** for its current **Export Hash**.
_Avoid_: Dirty video, Stale video

**Purge**:
Deliberately deleting an Exported Video's file, so it becomes an Unexported Video again.
_Avoid_: Clear (for a Purge; **Clear Animatic** is its own term), Unexport, Delete Exported Videos

**Overlay Render Cache**:
The kept renders of **Overlay** content, so an Overlay isn't rendered again each time its Video is exported.
_Avoid_: Overlay cache, Definition Card cache, Render directory

### Storage

**Storage Root**:
One of the drives CVM keeps its files on. A file can move between Storage Roots without anything else changing.
_Avoid_: Drive, Storage location, Volume

**Storage Bucket**:
A group of files the Storage page counts and moves together, such as one Course's footage, or all **Unused Footage**.
_Avoid_: Block, Group, Folder

**Shared Footage**:
The **Storage Bucket** of **Footage** used by more than one **Course**.
_Avoid_: Common footage, Reused footage

**Unused Footage**:
The **Storage Bucket** of filmed **Footage** that no **Clip** uses. It is the only Footage CVM will delete outright.
_Avoid_: Orphaned footage, Unreferenced footage, Dead footage

**Used Imported Footage**:
The **Storage Bucket** of **Imported Footage** that something uses.

**Unused Imported Footage**:
The **Storage Bucket** of **Imported Footage** that nothing uses. CVM never deletes it.
_Avoid_: Unused Footage

**Delete originals**:
Deleting the files left behind on one **Storage Root** after they were moved to another, once their copies are verified.
_Avoid_: Cleanup, Finish the move, Delete source

### Recording

**Recording Session**:
A period of time, from start to stop, during which clips are captured for one **Video**. Its takes land on that Video's row, so on the **Branch** whose **Draft** holds it; a Video on the **Main Branch** is never filmed. A Branch is not closed while one of its Videos has a Recording Session recording, and a take that lands after its Video is gone is refused, its Footage kept.
_Avoid_: Session, Take session, Recording

**Recorder**:
What films a **Clip**: CVM's own recorder today, or OBS for older Clips.
_Avoid_: Recording mode, Capture backend, New recorder

**Live Stream**:
The recorder's camera, screen and mic sent live to YouTube while a **Recording Session** runs.
_Avoid_: Stream (alone), Livestream recording, Broadcast

**Streamed Recording Session**:
A **Recording Session** that also feeds a **Live Stream**.
_Avoid_: Stream recording, Live take

**Go Live** / **End Stream**:
Starting and stopping a **Live Stream** together with its **Streamed Recording Session**.
_Avoid_: Start/Stop stream, Stop Stream, Go Offline

**Chat Highlight**:
A live chat message Matt showed on the **Live Stream**.
_Avoid_: Pinned message, Overlay, Callout

**Scene Override**:
A marker on a **Clip** that draws the whole Clip in one scene (Camera, Code or No Face), instead of the scenes that were live while it was filmed.
_Avoid_: Scene change, Layout

**No face** / **Diagram** / **With face** / **Custom**:
The four ways the Article Writer can take a screenshot from a **Clip**: the screen alone, the screen cut to the **Diagram Frame**, the screen with the face, or a hand-drawn crop.
_Avoid_: Scene Override, Hide camera, Screen-only mode, Crop box

**Diagram Frame**:
The part of the recorded screen that diagrams are drawn on, leaving room for the face.
_Avoid_: Safe area, Diagram view, Crop

**AV Calibration**:
A scripted check of Matt's mic level and its sync with the camera. Recording needs a recent one that passed.
_Avoid_: Audio Calibration, Sync calibration, Clap test, Mic check, Level check, Sound check

**Mic Offset**:
How much later Matt's mic is heard than it was recorded, so his voice lines up with the camera. Each **Recording Session** has one, usually measured by the **AV Calibration** of its camera and mic. Footage filmed in OBS has none.
_Avoid_: Audio delay, Sync offset, Lip-sync offset, Footage Sync Offset

**Pause**:
A marker on a **Clip** that holds a short pause after it in the edit.
_Avoid_: Beat, Gap, Hold

**Clip Zoom**:
A marker on a **Clip** that shows it slightly zoomed in, for visual variety across camera-only cuts.
_Avoid_: Punch-in, Ken Burns, Scale, Crop

**Suggestion**:
The next line the author could say while recording, shown on the teleprompter.
_Avoid_: Autofill, Prompt

**Filming Agent**:
The model the author films alongside, which offers **Suggestions** from one ongoing **Filming Agent Conversation** rather than a fresh request each time. It marks each Suggestion in its reply; the teleprompter shows only the last one. Behind a feature flag, on by default; with it off, Suggestions and **Steers** work as before. It is not an **Agent** (the **User** owned by a **Person**, with **Agent Keys**) and not an **Agent Session**: it has no User, no keys and no writes.
_Avoid_: Producer, Assistant, Copilot

**Filming Agent Conversation**:
The **Filming Agent**'s history: the brief it opens with (the Animatic, the target **Clip Mockup** and the transcripts so far), the events the editor tells it of, such as a **Clip** transcribed, the author's messages and its replies. Opening another **Video** keeps it and adds a "now on" brief of that Video. It is kept in the browser, so it survives a reload, and carries on until the author clears it. Nothing summarises it; the editor warns when it reaches about 80% of the model's context window.
_Avoid_: Producer Conversation, Session, Chat, Thread, History

**Steer**:
A short instruction the author gives at an Insertion Point to guide the next **Suggestion** there. A Clip recorded and transcribed at that Insertion Point uses it up; deleting that Clip brings it back.
_Avoid_: Prompt, Hint, Notes, Cue, Direction, Suggestion for the suggestion

**Transcription**:
Getting a **Clip**'s or **Footage**'s text from its audio.
_Avoid_: Caption, Subtitle

**Transcription Status**:
Where a **Clip**'s **Transcription** stands: queued, transcribing, failed or done.
_Avoid_: transcribedAt

### Layers

**Layer**:
One piece of a **Clip**'s picture. A Clip's Layers are drawn bottom to top.
_Avoid_: Track, Stack, Composition, Layout

**Scene Layer**:
The **Layer** that draws a **Clip**'s own recording in its scene layout. A Clip has at most one, at the bottom.
_Avoid_: Base layer, Background, Scene

**Footage Layer**:
A **Layer** that draws a cropped, positioned piece of a **Footage** file over part of a **Clip**.
_Avoid_: B-roll, Cutaway, Picture-in-picture, Inset

### Overlays and transitions

**Overlay**:
A rendered graphic shown on top of a Video's picture, starting at a moment in a **Clip**. Only one is visible at a time.
_Avoid_: Layer, Track, Effect

**Overlay Kind**:
Which content an **Overlay** carries: a **Definition Card**, a **Bullet Panel**, a **Chat Card** or a **Call to Action**.
_Avoid_: Type, Variant, Overlay Type

**Overlay Transform**:
The sideways slide of the footage that an **Overlay Kind** asks for while its **Overlay** is on screen, making room for it. It never magnifies the footage.
_Avoid_: Pan, Zoom

**Definition Card**:
An **Overlay** that defines a term on screen at the moment it is said.
_Avoid_: Term, Definition, Glossary Entry, Card, Tooltip

**Bullet Panel**:
An **Overlay** with a title and up to four **Bullets**, shown down the left of the frame.
_Avoid_: Bullet List, Side Panel, Callout, List Overlay

**Bullet**:
One line of a **Bullet Panel**, timed to appear as its words are said.
_Avoid_: Item, Point, Row, Line

**Chat Card**:
An **Overlay** on a Short that shows one **Chat Highlight**.
_Avoid_: Chat Overlay, Comment Card, Chat Highlight, Chat Spin

**Call to Action**:
An **Overlay** on a Short: a branded card with a headline and a subline.
_Avoid_: CTA, Advert, Promo, Pill

**Retiming Cascade**:
What recutting a **Clip** does to everything timed from its start, such as its **Overlays** and transcript words.

**Transform**:
An **Overlay**'s pan or zoom on the picture under it. Today it comes only from the **Overlay Kind**.
_Avoid_: Framing, Clip Zoom, Ken Burns, Pan

**Overlay Template** (not yet implemented):
A named, reusable **Overlay** an agent applies to a run of Clips.
_Avoid_: Treatment, Preset, Style

**Transition** (not yet implemented):
A rendered effect at the cut between two **Clips** that replaces footage, rather than sitting on top of it.
_Avoid_: Effect Clip, Bumper, Wipe

### Pitches

**Pitch**:
_Deprecated_ ([ADR 0064](https://github.com/mattpocock/personal-wiki/issues/1045)): plan a Course on the **Planning Diagram** and a Video in its **Animatic**. Existing Pitches stay readable through `cvm pitch`; their pages are gone ([ADR 0067](https://github.com/mattpocock/personal-wiki/issues/1049)).
The packaging for a video (the YouTube, newsletter and tweet copy, plus the thumbnail idea), written before the video is recorded.
_Avoid_: Idea, Concept, Draft

**Effort**:
_Deprecated_ ([ADR 0064](https://github.com/mattpocock/personal-wiki/issues/1045)), with the **Pitch**.
An estimate on a **Pitch** of how much work the video will be: low, medium or high.
_Avoid_: Estimate, Cost, Size, Complexity

### Reference video

**Reference Video**:
Another **Video** on the same **Lesson**, opened beside the one being recorded so the author can read its transcript.
_Avoid_: Previous Take, Reference Take, Source Video

### Diagrams

**Diagram**:
A named drawing whose snapshots change across the **Clips** it appears in.
_Avoid_: Drawing, Sketch, Canvas, Scene

**DiagramSnapshot**:
A copy of a Diagram's drawing at the moment a **Clip** was filmed.
_Avoid_: Frame, Revision, Checkpoint, Version

**Active Diagram**:
The Diagram the author is drawing on now.
_Avoid_: Current diagram, Open diagram

**Preserved Snapshot**:
A **DiagramSnapshot** kept in its Diagram's timeline even when no **Clip** uses it.
_Avoid_: Manual snapshot, Saved snapshot, Bookmark

**Restore to Head**:
Loading an older **DiagramSnapshot** back as the Active Diagram's current drawing, without losing the current one.
_Avoid_: Roll back, Undo

**Diagram Component**:
A named, unchanging piece of a drawing that can be put into any Diagram or **Thumbnail Diagram**.
_Avoid_: Component, Template, Stencil, Symbol

**Icon**:
A named glyph on a Diagram.
_Avoid_: Glyph, Symbol, Image

### Thumbnails

**Thumbnail**:
The image a **Video** shows on YouTube: the author's face, a **Thumbnail Diagram**, and a **Cutout** over the drawing.
_Avoid_: Cover, Poster, Preview

**Thumbnail Diagram**:
The drawing that belongs to one **Thumbnail**, edited in place beside the author's face. It is not a **Diagram** and has no snapshots. It starts empty; shapes inserted from a Diagram, a **DiagramSnapshot** or another Thumbnail Diagram remember where they came from.
_Avoid_: Thumbnail Drawing, Thumbnail Diagram Snapshot, Thumbnail Scene

**Cutout**:
The author's face with its background removed, laid over a **Thumbnail Diagram** so the face sits in front of it.
_Avoid_: Mask, Sticker

### Lesson body

**Quiz**:
A block of questions in a Lesson's article, answered by the reader on aihero.dev.
_Avoid_: Test, Assessment, Question block, Exercise

**Commit Map**:
The list of commits in the course repo that a lesson uses, at the top of its article.
_Avoid_: Checkpoint, Commit list

### Video destinations

**Skills Changelog**:
A published AI Hero entry for one **Video**: an article plus a newsletter draft.
_Avoid_: Changelog, Skill post, Changelog entry

### Posting Shorts

**Posting Queue**:
CVM's ordered list of Shorts waiting to be posted to YouTube and TikTok. Each entry is Queued, Posting, Posted, Held (the outcome of a post is unknown and waits for the author), Failed or Removed.
_Avoid_: Queue (unqualified), Buffer Queue

**Post Now**:
Sending a Queued Short out at the next opportunity, ahead of the **Posting Slots**.
_Avoid_: Post immediately, Skip the queue

**Posting Slot**:
A time of day when the head of the **Posting Queue** is posted.
_Avoid_: Schedule slot, Time slot

**Slot Schedule**:
The rule that decides how many **Posting Slots** a day gets, and when they are, from the **Posting Queue**'s length at 00:00 UK time. Every day gets at least one (13:00), even when the queue was empty at 00:00; a missed day is not made up.
_Avoid_: Posting schedule, Buffer schedule

### Dependencies

**Learning Goal Dependency**:
A link from a **Learning Goal** to another that must be learned first. It may cross **Sections**, and no chain of them may loop back to where it started. An archived Learning Goal's dependencies are kept, but don't count until it is restored. A Commit carries the dependencies between the goals it carries.
_Avoid_: Goal edge, Prerequisite arrow, Lesson Dependency

**Planning Flag**:
Something wrong with a Course's plan, read from its **Learning Goals**, Lessons and **Learning Goal Dependencies**, or from the boxes on its **Planning Diagram**. It is warned about, never prevented.
_Avoid_: Planning error, Lint, Validation error

**Order Violation**:
A **Planning Flag** on a **Learning Goal** whose prerequisite is taught in a later Lesson, in the same **Section** or a later one. A goal or prerequisite with no Lesson raises none, and neither does a prerequisite in the same Lesson.
_Avoid_: Lesson-Order Flag, Section-Order Flag, Cross-Section violation, Broken dependency, Invalid order

**Ambiguity Flag**:
A **Planning Flag** from the boxes on the **Planning Diagram**: a goal box whose centre is inside two Lesson boxes, or two overlapping Lesson boxes. The canvas shows them in red. A goal's box is drawn inside its own Lesson's box, so it can't sit outside it, or over a Lesson box it doesn't belong to, unless Lesson boxes overlap.
_Avoid_: Geometry error, Overlap warning

**Planning Diagram**:
A Course's one canvas of its **Learning Goals**, each coloured by its Lesson's **Section** (a goal with no Lesson is grey), whose arrows between them are its **Learning Goal Dependencies**. Which of those arrows there are comes from the dependencies of the Draft it shows: drawing, deleting or re-ending one writes the dependency, a dependency added elsewhere draws its arrow, and one removed elsewhere takes it off. A hand-bent arrow's bend is kept in its **Diagram Layout** by the **Lineages** of the two goals it joins, so it stays bent, even through a Draft or Branch that lacks its dependency; free arrows, to a note, a rectangle, a box or nothing, are kept there too. Its **Lessons** can sit on it too, as boxes in their Section's colour, always behind the goals and arrows, each listing its Lesson's **Videos** with an "Add Video" that makes a new one there. Dropping a goal box puts its goal in the Lesson whose box holds its centre; dropped outside every box, it leaves its Lesson, unless that Lesson has no box on the canvas. The Lesson box decides too: making, placing, moving or resizing a Lesson's box puts each goal whose centre it alone now covers in that Lesson, and a goal of that Lesson whose centre the box leaves behind leaves it, staying where it is. A goal's box is drawn inside the box of the Lesson the shown Draft gives it, however the goal got there; a goal with no Lesson, or whose Lesson has no box, sits on its own. A Lesson's box never grows or resizes itself: only resizing it changes its size, and what doesn't fit in it is clipped. Goal boxes are never part of a Lesson's box: dragging a Lesson's box moves only that box, alt-dragging it makes a new Lesson in the same Section with the same title and a box of its own, holding none of the goals, and removing it leaves its goals where they are. Editing it edits the goals, dependencies and Lesson titles themselves. Where each box sits, each Section's colour, each arrow's bend and its notes and drawings are its **Diagram Layout**, which a Commit doesn't copy and a Revert leaves alone.
_Avoid_: Goal map, Learning graph, Diagram (that's a drawing for Clips)

**Diagram Layout**:
Everything a Course's **Planning Diagram** keeps outside Commits, belonging to the Course rather than a Draft, a Commit or a Branch, the same on every machine and never merged: where each goal's and Lesson's box sits and its size, each **Section**'s colour, the bend of each hand-bent goal arrow, and the notes, rectangles, drawings and free arrows. Each box is keyed by the **Lineage** of its goal, Lesson or Section, and each bend by the Lineages of the two goals its arrow joins, so all of them are drawn for whichever Draft is shown; one whose Lineage the shown Draft lacks draws nothing and is kept, so it comes back if the Lineage does. A goal whose Lesson has a box is kept relative to that box, so moved to another Lesson elsewhere it keeps its spot in the new box, pulled inside it if needed; moving a Lesson's box resaves its goals, since they stay where they were on the canvas. A box, a colour or a bend saves on its own and the last save wins, with no **Rev**; the notes and drawings are saved together, with a Rev. A free arrow bound to a box the shown Draft doesn't draw is shown unbound at its last end point, and bound again when the box is back. Remove from Diagram deletes the box's position; deleting the goal or Lesson keeps it.
_Avoid_: Placement, Scribbles, Arrow Bend, Section Colour (its parts have no terms of their own), Layout alone

**Unplaced Goal**:
A **Learning Goal** with no box on the **Planning Diagram**.
_Avoid_: Parked, Stashed, Unassigned

### Users

**User**:
Anyone or anything that acts in the CVM: a **Person** or an **Agent**. A User is deactivated, never deleted, so what it did stays attributed to it; a deactivated User, or an Agent whose owner is deactivated, acts as nobody. `matt`, the first Person, and `matt/legacy` were made by migration 0071.
_Avoid_: Account, Member (a Member is a Person on a Course), Principal

**Person**:
A **User** who is a human. A Person owns no one and is owned by no one.
_Avoid_: Human user, Author (when meaning the User)

**Agent**:
A **User** owned by a **Person**, named `<owner>/<name>`, such as `matt/legacy`, which every key made before Agents belongs to. Any Person makes their own (`cvm agent create`, or the desktop's Agents page). It acts as itself, with its owner's rights, but never makes an Agent or an **Agent Key**. It authenticates with Agent Keys. Never confuse with an **Agent Session**, a filmed Claude Code session.
_Avoid_: Bot, Service account, Robot

**Admin**:
A flag on a **Person**: never on an **Agent**.
_Avoid_: Superuser, Owner

**Acting User**:
The **User** a request, a Job or a command runs as. The API resolves it from the request's **Agent Key** or **Login**; the desktop app from the signed-in Person's desktop **Login** ([ADR 0069](https://github.com/mattpocock/personal-wiki/issues/1054)); the recorder's ingest and the database-backed **Local-only Commands** act as `matt`. The **Sidecar** runs each **Job** as the User who started it, and work nobody started (its scheduled sweeps and ticks) as `matt`. Every write needs one: the **Draft** guard requires it. `cvm whoami` prints it.
_Avoid_: Current user, Session user, Caller

**Login**:
One device or machine a **Person** is signed in on, each its own credential, revoked on its own: logging one out leaves the others working. It renews on every use and ends after 90 days unused, which is refused once with "This login ended after 90 days unused. Run `cvm login`." `cvm login` makes one for the CLI and saves it, mode 0600, in the user's config directory, keyed by API URL; `CVM_API_TOKEN`, when set, wins over it. The desktop app signs in once per device and keeps its Login in an `HttpOnly` cookie; the Account page lists a Person's Logins and revokes any.
_Avoid_: Session (an **Agent Session** is a filmed Claude Code session), Sign-in token

**Login Request**:
`cvm login` waiting for a **Person** to approve it: a user code (two groups of four consonants, such as `WDJB-MJHT`) the Person checks against their terminal, and a secret request id the CLI collects its **Login** with, once. It lasts 10 minutes. It is approved from the desktop app or with `cvm login approve <code>`, never by an **Agent**, and the new Login is the approving Person's.
_Avoid_: Device code, Login code

**Login Link**:
A one-time way in for a **Person** with no **Login** yet: an **Admin** makes one (`cvm user create` hands one back, `cvm user login-link` makes another) and passes it on by hand, since the CVM sends no email. It works once, within 15 minutes, and becomes a new Login for that Person: `cvm login --link <link>` on the CLI, or the desktop's sign-in. Never for an **Agent**. On the author's machine, `cvm admin login-link <name>` prints one straight from the database, for the first sign-in. Deactivating a User ends any still waiting.
_Avoid_: Invite, Magic link, Setup link

**Member**:
A **Person** on a Course, granted by an **Admin**. A Member may read the Course and, with **Rights**, do more there. An **Agent** is never a Member: it acts with its owner's Membership. An Admin holds every Right on every Course without being one. `cvm course member` manages them.
_Avoid_: Collaborator, Contributor, Participant

**Rights**:
What a **Member** may do on their Course beyond reading it: **Can Merge** (edit the **Draft** and Commit, until Branches exist the Draft is the Main Branch's; and merge a **Change Request**, a Revert's included) and **Can Publish** (Publish). Each is granted and removed per Member, and each change is an **Edit** (`grant` or `revoke`). Everything not Course-scoped is Admin-only. One `authorize(user, action)` decides every act.
_Avoid_: Permissions, Roles, Scopes

**Edit Log**:
The append-only record of who changed what, when: one **Edit** per write: to the **Draft**, to a Course, Pitch, Diagram, Thumbnail, standalone Video, Short or Video File, per Commit, Revert and Publish, and per change to a **Member**'s **Rights**. Only identity writes (Users, Agent Keys, Logins) record none. Nothing updates or deletes an Edit; the database refuses both. Commits made before it existed carry one backfilled `commit` Edit each, attributed to `matt`. `cvm edit-log` lists it.
_Avoid_: Audit log, History, Activity feed

**Edit**:
One entry in the **Edit Log**: the **Acting User**, the time, the Course, the **Branch** it landed on, the kind of entity, its **Lineage** (or its id, for an Overlay, Clip Web Link, Posting Queue entry, Commit, Pitch, Diagram, Diagram Component or Clip Mockup Comment; the Person's id, for a **Member**; the owner's Lineage, for a Thumbnail, Video File, Learning Goal Dependency or a row of the Diagram Layout; the Branch's id, for a **Branch** created or deleted; the Person's id, for a **Branch Editor** added or removed) and the action (create, update, move, archive, restore, delete, commit, revert, publish, grant, revoke). A write outside any Course (a Pitch, a Diagram, a standalone Video) records a null Course. It is written in the same transaction as the write it records, so a failed write leaves none; a Video File's Edit, whose write is to disk, follows it. A write made of several smaller writes, such as a move that renumbers its siblings, records one Edit per entity the author acted on.
_Avoid_: Change, Event, Revision

### Remote access

**Agent Key**:
A named credential an **Agent** authenticates with, put on a box as `CVM_API_TOKEN`. Only the Agent's owner makes one (`cvm agent-key create`), and its secret is shown once. The owner or an **Admin** lists keys (made and last used, never a secret) and revokes them, one at a time: revoking one leaves the Agent's other keys working. Its name is unique among the Agent's live keys. It expires 90 days out by default; its owner may pick another number of days, or never.
_Avoid_: API Token (the old name: every API Token is now a key of `matt/legacy`), API key, Password, Secret

**Remote Box**:
Any machine that is not the author's, working with the domain data through an **Agent Key**.
_Avoid_: Server, Agent machine

**Local-only Command**:
A command that needs the author's own machine and refuses to run on a **Remote Box**.
_Avoid_: Offline command, Machine command, Disabled command

**Profile**:
Which of the app's surfaces a machine runs. The **full** profile, the default, runs everything. The **planning** profile, for a machine with no footage, runs only Courses, their structure, **Learning Goals**, the **Planning Diagram** and **Agents**: it runs no **Sidecar** and no recording, and it needs no **Storage Root**.
_Avoid_: Mode, Flavour, Environment

### Time tracking

**Active Time**:
The stretches people work in the CVM, each labelled with one **Activity**: while a CVM tab is visible and focused and someone is interacting with it (an input, or a Clip or **Clip Mockup** playing), ending at their last interaction once they have been idle for 2 minutes; and every **Recording Session**, from start to stop, whatever has focus. Each stretch is tied to the **Course** it was about where there is one (a Course's pages; a Video's tabs, its Streaming tab and its Recording Sessions, through the Video's Lesson), and to the **Video** when there is one. A UI stretch also names its page's route, with each id replaced by its param's name (`/courses/:courseId`); moving to another route starts a new stretch. Each stretch also names the **Branch** its page was on (a Video's tabs and Recording Sessions: the Branch of the **Draft** or **Commit** the Video is in; a Course's pages: its **Main Branch**), by the Branch's row, so the name outlives the Branch's Draft; and a UI stretch names the **User** who spent it (the **Acting User** of its tab), so Active Time can be read per Branch and per person. Spans from before Branches and Users were recorded name neither, and read as "unknown". Only the spans, their Activity, their route and those four ids are kept, never what was on screen. Overlapping stretches count once. `cvm active-time stats` reports it, by Course with `--by course`, by route with `--by route`, by Branch with `--by branch` and by User with `--by user`. See [ADR 0066](https://github.com/mattpocock/personal-wiki/issues/1047).
_Avoid_: Screen time, Session time, Tracked time, Work time

**Activity**:
What a stretch of **Active Time** was spent on: **planning** (a Course's structure, its Sections, the **Planning Diagram**; on older spans, Pitches), **video review** (the video editor with Filming off), **diagramming** (the Diagram Playground), **filming** (a **Recording Session**, the video editor with Filming on, the Streaming tab, an AV Calibration) or **other** (everything else). Two more are found only on older spans, and nothing records them now: **animatic review** (the Animatic page, now gone) and **editing** (the video editor before its Filming toggle). Where stretches overlap, each instant counts for the highest: filming, then diagramming, editing, video review, animatic review, planning, other. So the Diagram Playground during a Recording Session is filming.
_Avoid_: Mode (that's a **Profile**), Category, Task, Idle (as an Activity: idle time is simply not Active Time)

### Background work

**Job**:
Work the author starts and walks away from, such as an export, a render, a post or a **Publish**. It keeps going when the browser closes. It records the **User** who started it, the **Acting User** that enqueued it, and runs as them: its **Edits** are theirs and carry its id, and the Jobs it starts are theirs too. Every Job made before Users is `matt`'s, marked backfilled.
_Avoid_: Task, Upload, Background request

**Sidecar**:
The process beside the app that runs **Jobs**.
_Avoid_: Worker, Daemon, Queue
