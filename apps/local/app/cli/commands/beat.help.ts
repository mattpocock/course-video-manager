/**
 * Long-form --help text for the `cvm beat` verbs, split out of beat.ts
 * to keep that command module under the repo's per-file token budget. These
 * are domain-teaching prose strings consumed only by Command.withDescription.
 */
export const HELP = `Beat — the film-time planning units of a single Video.

DEPRECATED (ADR 0062). Planning has moved to the Planning Diagram (Learning
Goals grouped into Lessons) and to a Video's Animatic ('cvm clip-mockup').
Don't plan new Videos in Beats. Existing Beats stay readable: 'list' and a
Learning Goal's 'beatIds' work as before, silently. Every write ('add',
'update', 'move', 'delete') still works but prints one deprecation warning on
stderr first; stdout and the exit code are unchanged.

A Beat is one unit of a Video's PLAN: an ordered, pre-recording sketch of
"what this video does for the viewer", authored before the video is recorded.
Beats belong to a Video (not the Lesson/Pitch); each Video carries its own
plan and a Beat can be moved between Videos (its parent videoId is mutable).

Deliberately distinct from a Chapter/Clip: a Beat is the INTENDED structure
("what I planned to shoot") and need not map to any recorded Chapter or Clip
("what I shot"). Beats are an in-app authoring aid and are NEVER published.

beat is one of cvm's write-capable nouns: it has add/update/delete/move in
addition to list (lesson, video and pitch also carry write verbs now — see
'cvm --help'). Writes are immediate — no confirmation, no dry-run. archived ==
deleted (a deleted Beat is gone).

Beat kinds (the film-time job, from the Mise en Place glossary):
  definition   Explain a concept, term, or idea
  walkthrough  Step through existing code or a process
  playthrough  Build something live, start to finish
  quest        Set the viewer a challenge to attempt
  reaction     React to or review code or content
  setup        Note what the playground repo needs (never published)

Positioning (add & move): pick a place with an anchor, not an index —
  --before <id>  before that beat | --after <id>  after it | (neither) end.
--before/--after are mutually exclusive; the CLI computes the fractional order.

Every Beat is expected to serve at least one Learning Goal of its Section (see
'cvm learning-goal --help'): a Section that has any Learning Goals surfaces a
warning in the UI for a Beat that serves none, and for a Learning Goal no Beat
yet serves. Attach Learning Goals at creation with 'add --learning-goal', or
attach/detach them later with 'update --learning-goal' /
'update --clear-learning-goals' below.

Output fields: id, videoId, kind, title, description (never published), order
(fractional sort key), learningGoalIds (Learning Goals this Beat serves),
archived, createdAt.

Verbs (flags come BEFORE the positional <id> — a flag after it exits 3):
  list   --video|--lesson|--section <id>  An active hierarchy scope's ordered plan
  add    --video|--pitch <id> [flags]  Create a Beat in a Video's plan
                                   (--pitch targets a pitch's video;
                                   --learning-goal links Goals up front)
  update [flags] <id>              Patch title/description/kind/learning goals
  move   --video <id> [flags] <id> Reorder, or move to another Video
  delete <id>                      Archive (delete) a Beat

Every write echoes the affected row as one pretty JSON object.

Examples:
  cvm beat list --video vid_123
  cvm beat list --lesson les_123
  cvm beat list --section sec_123
  cvm beat add --video vid_123 --kind quest --title "Try it" --learning-goal goal_1
  cvm beat update --title "Setup" --kind walkthrough seg_456
  cvm beat move --video vid_123 --after seg_789 seg_456
  cvm beat delete seg_456`;

export const LIST_HELP = `List an active Video, Lesson, or Section's full, ordered Beat plan as NDJSON
(one compact JSON object per line; empty plan prints nothing). Requires EXACTLY
ONE of --video <videoId>, --lesson <lessonId>, or --section <sectionId>.

The list is the COMPLETE active plan. A Video's Beats sort by 'order' ascending
(plan order). A Lesson's Videos sort by title, then their Beats by plan order.
A Section's Lessons sort by order, then each Lesson's Videos by title, then
their Beats by plan order. Archived (deleted) Beats and archived hierarchy
records are always excluded — there is no flag to include them.

By DEFAULT each line is the compact projection: id, kind
(definition|walkthrough|playthrough|quest|reaction|setup), title, learningGoalIds
(Learning Goals this Beat serves). 'order' (the fractional sort key) is
omitted from this projection: the NDJSON stream is already sorted by it, so
the field would only repeat each line's own position. Pass --full for the
complete row, which adds order back plus description (in-app planning note;
never published), videoId (redundant under --video; the only way to tell rows
apart under --lesson/--section), archived (always false) and createdAt.

Find ids with 'cvm video list', 'cvm lesson list --section <id>', or
'cvm section list --course <id>'.

Examples:
  cvm beat list --video vid_123
  cvm beat list --lesson les_123
  cvm beat list --section sec_123
  cvm beat list --video vid_123 | jq -r '.title'
  cvm beat list --video vid_123 | jq -r 'select(.kind=="walkthrough") | .id'`;

export const ADD_HELP = `Create a Beat in a Video's plan. Requires EXACTLY ONE of --video / --pitch
to name the target video (passing both, or neither, is invalid input, exit 3).

Flags:
  --video <id>        the Video to add the Beat to.
  --pitch <id>        target a PITCH's video instead: resolves the pitch's single
                      active video and adds the Beat there. If the pitch has
                      NO video yet, one is AUTO-CREATED (named after the pitch)
                      and the Beat is added to it — so 'add --pitch' can have
                      the side effect of creating a video. If the pitch has more
                      than one video it is ambiguous: invalid input (exit 3);
                      target the video directly with --video. An unknown or
                      archived pitch id is a not-found (exit 2).
  --kind <kind>       one of definition|walkthrough|playthrough|quest|reaction|setup.
                      Defaults to 'definition'.
  --title <text>      short label (default "").
  --description <text> free-text planning note (default ""; never published).
  --before <id>       place immediately before that beat.
  --after <id>        place immediately after that beat.
                      (omit both --before/--after to append to the end.)
  --learning-goal <id> OPTIONAL. Attach this Learning Goal to the new Beat
                      (repeatable; pass the flag once per Goal). Omit it to
                      create a Beat that serves no Goal yet — 'setup' Beats
                      never need one. Once the Section has Learning Goals,
                      every other Beat is expected to serve at least one, so
                      when you already know the Goal prefer this to a
                      follow-up 'beat update --learning-goal' — one call, not
                      two. Same ids, same validation and same errors as
                      'update --learning-goal': an unknown or archived
                      Learning Goal id is a not-found (exit 2), and it is
                      checked BEFORE the Beat is created, so a bad id leaves
                      no Beat behind.

Echoes the created Beat row (including its new id, computed order and
learningGoalIds) as one pretty JSON object. --before/--after are mutually
exclusive; an anchor that is not a beat of the target video is a not-found
(exit 2).

Examples:
  cvm beat add --video vid_123
  cvm beat add --video vid_123 --kind quest --title "Try it" --description "..."
  cvm beat add --video vid_123 --before seg_456
  cvm beat add --video vid_123 --title "Setup" --learning-goal goal_1
  cvm beat add --video vid_123 --learning-goal goal_1 --learning-goal goal_2
  cvm beat add --pitch pit_123 --kind quest --title "Try it"`;

export const UPDATE_HELP = `Patch a single Beat's content by id. At least one of --title / --description
/ --kind / --learning-goal / --clear-learning-goals is required (an update
with no fields is an invalid-input error, exit 3).

update ONLY changes content — it never repositions the Beat or moves it
between Videos (use 'move' for that). Only the flags you pass change; the rest
are left untouched.

Flags:
  --title <text>          new short label.
  --description <text>    new planning note (never published).
  --kind <kind>            definition|walkthrough|playthrough|quest|reaction|setup.
  --learning-goal <id>     attach this Learning Goal (repeatable). REPLACES the
                           Beat's full set of Learning Goals — this is not an
                           incremental add, so pass every id the Beat should
                           serve, not just the new one. Mutually exclusive
                           with --clear-learning-goals. An unknown or archived
                           Learning Goal id is a not-found (exit 2).
  --clear-learning-goals   detach every Learning Goal from this Beat. Mutually
                           exclusive with --learning-goal.
  --expected-rev <n>       the Rev you last read: the 'rev' every list, add and
                           update prints. The write lands only while the Beat
                           is still at that Rev. If anything saved it since
                           (the app, another agent), it is a Stale Write: exit
                           8, _tag StaleWriteError with its currentRev, nothing
                           written. Read it again and redo the edit. Without
                           the flag the write is unchecked, and still bumps
                           the Rev.

Every flag lands in one write, so the Rev is checked once and bumped once.
Echoes the updated Beat row, its new 'rev' included; move and delete leave
the Rev alone. An unknown or already-deleted id is a not-found (exit 2). Flags
must come BEFORE the <id> (a flag after it exits 3).

Examples:
  cvm beat update --title "Setup" seg_456
  cvm beat update --kind walkthrough --description "Step through it" seg_456
  cvm beat update --learning-goal goal_1 --learning-goal goal_2 seg_456
  cvm beat update --clear-learning-goals seg_456
  cvm beat update --expected-rev 3 --title "Setup" seg_456`;

export const MOVE_HELP = `Reposition a Beat within its plan, or move it into another Video. Requires
--video <targetVideoId> (pass the Beat's CURRENT video to reorder in place,
or a DIFFERENT video to drag it across).

Placement uses the same anchors as 'add':
  --before <id>  place immediately before that beat (of --video).
  --after  <id>  place immediately after it.
  (neither)      append to the end of --video's plan.

--before/--after are mutually exclusive and must name a beat of --video;
otherwise it is a not-found (exit 2). Echoes the moved Beat row with its new
videoId and computed order. Flags must come BEFORE the <id> (a flag after it
exits 3).

Examples:
  cvm beat move --video vid_123 --after seg_789 seg_456   # reorder in place
  cvm beat move --video vid_123 --before seg_789 seg_456
  cvm beat move --video vid_999 seg_456                   # to another video, end`;

export const DELETE_HELP = `Delete (archive) a single Beat by id. For Beats, archived == deleted: the
Beat is removed from its plan and can never be listed or addressed again
(there is no restore verb). Also removes its links to any Learning Goals it
served — a deleted Beat's id will not linger in a Learning Goal's 'beatIds'
(see 'cvm learning-goal --help'; 'update --unlink-beat' is the cleanup verb
for a stale link left by some other means).

Immediate — there is no confirmation prompt (this is an agent-facing tool).
Echoes the now-archived row ({ ..., archived: true }). An unknown or
already-deleted id is a not-found (exit 2).

Example:
  cvm beat delete seg_456`;
