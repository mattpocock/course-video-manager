/**
 * Long-form --help text for the `cvm clip` verbs, split out of clip.ts to keep
 * that command module under the repo's per-file token budget. These are
 * domain-teaching prose strings consumed only by Command.withDescription.
 */
import { MINIMUM_CLIP_LENGTH_SECONDS } from "@/silence-detection-constants";

export const CLIP_HELP = `clip — a timestamped slice of source footage on a Video's recorded timeline.

A Clip is one captured segment of source footage, defined by a source filename and an in/out
window into it (sourceStartTime/sourceEndTime, seconds). Clips and Chapters share one fractional
'order' space; interleaving them in order is what forms the Video's Transcript. A clip's 'text' is
its spoken transcription, and 'transcriptionStatus' says where its Transcription stands: "queued"
(recorded, waiting), "transcribing", "failed" (the last attempt did not finish; any earlier text is
kept, and re-transcribing in the editor is the fix) or "done" (its text may be empty: nothing was
said). Clips are children of a Video, addressed by id only; there is no version
scoping. 'list'/'get' default to ACTIVE clips only, but unlike most other archived nouns a Clip's
archive is a REVIEW SURFACE, not a one-way trapdoor: pass --archived to either verb to reveal
soft-deleted clips (so a wrongly-deleted one can be found), and 'clip restore' undoes 'clip delete'.

Recorder and scenes: each Clip's Recorder is OBS or the CVM recorder, and one Video may hold both.
The CVM recorder is the only one that records now; OBS Clips are old ones, kept as they are. An OBS Clip is cut from one Footage file with the scene baked in; its 'scene' is the scene OBS reported. A CVM-recorder Clip
points at a Recording Session ('recordingSessionId'; 'clip list' also carries the session's files,
mic offset and scene timeline as 'recordingSession'): its camera, screen and mic Footage on one
shared clock, plus which scene was live from each moment. A Short's Recording Session ('format'
"short") may be camera-only: with 'screenCaptured' false no screen file was written, so its
'screenFilePath' names no file (do not open it) and only Camera can be drawn. Its picture is drawn at export from those
files and that timeline, so a scene change in the middle of the Clip changes the picture there; its
'videoFilename' is the session's mic file and its 'scene' is the scene live at its start. A Scene
Override ('sceneOverride': "Camera", "Code" or "No Face", set from the editor) draws the whole Clip
in one scene instead; null follows the timeline. An OBS Clip cannot have one. 'effectiveScene' is
sceneOverride ?? scene — the scene every rule (Clip Zoom) is judged on; filter on it, not 'scene'.

Verbs:
  clip list --video <videoId> [--archived]   clips on a Video, in timeline order (NDJSON)
  clip get [--archived] <id...>              fetch one or more clips by id (variadic)
  clip add --video <id> --source <p> --start <t> --end <t>
                                             cut a new clip, text sliced from <source>'s cached transcript
  clip update <id> [flags]                   set --zoom and/or retime --start/--end
  clip split --at <t|word:n> <id>            split into two adjacent clips at a word boundary
  clip move <id> --before/--after <id>       reposition within the timeline
  clip move <id> --video <id> [--before/--after <id>]   move onto another Video's timeline
  clip delete <id>                           archive the clip (soft delete; see 'clip restore')
  clip restore <id>                          undo 'clip delete'
  clip words <id>                            the clip's Transcript Words, in spoken order (NDJSON)
  clip edit-transcript --find <t> --replace <t> <id>
                                             fix a misheard word in the clip's text (and its words)
  clip layer list|add|update|move|remove     the clip's Layers: its picture (see 'clip layer --help')
  clip update --layers-from <id> <id...>     copy one clip's Layers onto others
  clip frame --at <t> <id>                   a PNG of a clip as its render ships it (Short or Landscape)

All writes are immediate — no confirmation, no dry-run (agent-facing tool). There is no 'clip tree'
(clips are leaves) — use 'video tree' then 'clip get'. 'clip add' cuts a single clip from a footage
file + time range and takes its text from that footage's cached transcript (see 'cvm footage').`;

export const UPDATE_HELP = `Update a Clip: set its Clip Zoom and/or retime its cut, or copy another Clip's Layers.

At least one of --zoom / --start / --end / --layers-from is required.

--layers-from <clip>: copy that Clip's Layers (see 'clip layer') onto every clip named, in one
write: 'clip update --layers-from clip_src clip_a clip_b'. A copy each; nothing is linked, so
editing one later changes no other. It goes alone (no --zoom / --start / --end), and is refused
whole (exit 3) when any clip cannot take them (camera/screen on a clip with no Recording Session).
Layers with no Scene Layer drop each clip's Clip Zoom. --zoom / --start / --end update one clip at
a time.

--zoom <t>: "none" (as filmed) or "subtle", rendering the clip slightly tighter so a run of
face-only camera clips has some visual change across its cuts. Only camera scenes can be zoomed —
'Camera' and 'TikTok Face' — judged on the clip's 'effectiveScene' (its Scene Override if it has
one, else its recorded scene). Anything else (a 'Code' clip, or a clip filmed before CVM recorded
scenes) is refused with exit 3. It zooms only the clip's Scene Layer (its Footage Layers keep their
Placement), so a clip whose Layers have no Scene Layer is refused too (exit 3). A Scene Override
that moves a zoomed clip off a camera scene drops its zoom, and so does removing its Scene Layer.
Reaches the Export Hash, so setting it marks the Video for re-export.

--start / --end <seconds>: move the in/out point into the source file. Either can be passed alone
(the other keeps its current value) or both together. Rejected with exit 3 if the resulting range
has start >= end, or is shorter than the ${MINIMUM_CLIP_LENGTH_SECONDS}s minimum clip length.

IMPORTANT: retiming does NOT touch 'text' or 'transcribedAt' — the transcript is not
re-generated for the new range. A retimed clip's text can be stale until something re-transcribes
it; there is currently no CLI signal for "this text no longer matches this range" (only
transcriptionStatus, which says whether a Transcription landed at all).

Retiming DOES cascade to everything positioned relative to the clip's start, in the same
transaction as the recut itself, because moving the in-point moves the footage out from under
every stored offset (and a Footage Layer of a file keeps showing the same Footage at the same
moment: its start and span move with the cut):

  Transcript Words ('cvm clip words') are shifted by the same delta as the recut. A word the new
  range cuts into is KEPT, clamped to the edge, when most of it (over half) is inside or the cut
  is within 0.15s of its edge, so a Short cut there still captions it; otherwise it is DROPPED, as
  is a word wholly outside. Words are read-side data, reproducible by re-transcribing, and one
  claiming a moment the clip no longer holds is worse than no word at all.

  Overlays ('cvm overlay list') anchored to the clip have their 'at' shifted by that same delta,
  and an anchor pushed out of the new range is CLAMPED back inside it — to 0, or to the clip's new
  end (which for the video's final clip is the video's last frame). An Overlay is NEVER deleted by
  a retime, and its title/description are never touched: an unrelated trim must not be able to
  destroy hand-authored content. Check 'cvm overlay list --clip <id>' after a big retime — a
  clamped Definition Card is in the wrong place until you move it.

Examples:
  cvm clip update --branch rework clip_abc --zoom subtle
  cvm clip update --branch rework clip_abc --start 12.4 --end 18.9
  cvm clip update --branch rework clip_abc --end 18.9 --zoom none

  # Zoom every camera clip on a video:
  cvm clip list --video vid_123 \
    | jq -r 'select(.effectiveScene == "Camera") | .id' \
    | xargs -n1 -I{} cvm clip update {} --zoom subtle`;

export const MOVE_HELP = `Reposition a Clip within its Video's timeline, or move it onto another Video.

Within its own Video: requires exactly one of --before / --after <id>, where <id> is another
active item on the SAME video. Clips and Chapters share one fractional order space, so the new
position is computed against both — landing a clip "after" the last clip before a Chapter is
well-defined even though the anchor id is a clip.

Across Videos: --video <targetVideoId> moves the clip onto that Video's timeline. --before /
--after are then optional and resolve against the TARGET Video's timeline; with neither, the clip
is appended to the END of the target's timeline. Only the clip's Video and order change — its id,
text, scene, profile, Diagram Snapshot, Transcript Words and Web Links all travel with it.
Nothing is copied or deleted and no transcript is needed. Both the clip's current Video and the
target Video must be in the Draft. A clip that anchors Overlays is refused (exit 3): an
Overlay cannot move to another Video, so delete them first. --video naming the clip's own Video
is a plain reposition (and then needs --before / --after).

This jumps straight to an arbitrary position in one call, unlike a step-by-step up/down nudge.

Immediate — there is no confirmation prompt (this is an agent-facing tool).

Examples:
  cvm clip move --branch rework clip_abc --before clip_def   # clip_abc lands immediately before clip_def
  cvm clip move --branch rework clip_abc --after clip_def    # clip_abc lands immediately after clip_def
  cvm clip move --branch rework --video vid_456 clip_abc     # clip_abc moves to the end of vid_456
  cvm clip move --branch rework --video vid_456 --before clip_xyz clip_abc   # onto vid_456, before clip_xyz

  # Move every clip of one Video onto another, keeping their order:
  cvm clip list --video vid_123 | jq -r '.id' \\
    | xargs -n1 cvm clip move --video vid_456`;

export const ADD_HELP = `Add a single Clip to a Video's timeline, cut from a source footage file.

Requires --video <id>, --source <path>, --start <t> and --end <t> (seconds).
Optionally one of --before / --after <id> to place it; with neither, the clip is
appended to the END of the Video's timeline.

TEXT comes from the CACHED footage transcript, not a fresh transcription: the
words of '<source>'s cached transcript (produced by 'cvm footage transcribe')
that fall in [start, end) are sliced out as the clip's 'text'. If '<source>' has
no cached transcript this is refused (exit 3) — run 'cvm footage transcribe
<source>' first. There is no live Whisper call here.

The SAME slice also populates the clip's Transcript Words (see 'clip words'),
re-based so 0 is the clip's own start — so a clip cut this way has per-word
timing straight away, with no re-transcribe step.

--before / --after resolve exactly like 'clip move': the anchor is another item
on the SAME video, and because clips and chapters share one order space the new
clip lands correctly even when the neighbour is a Chapter. The resulting clip is
an ordinary Clip in every way — zoomable, movable, deletable, listed by
'clip list' — except its Clip Origin, which is 'cli': it is cut from Footage
already filmed, so it never counts in the footage stats. Rejected (exit 3) if start >= end or the range is shorter than the
${MINIMUM_CLIP_LENGTH_SECONDS}s minimum clip length; an unknown --video is a
not-found (exit 2).

--source is Footage addressed the way 'cvm footage transcribe' addresses it: a
ROOT-RELATIVE path ("raw-footage/take.mkv", "raw-footage/imported/interview.mp4")
is looked up on each Storage Root in order, whatever directory you run from; an
absolute path is read where it is. The Clip stores its 'videoFilename'
ROOT-RELATIVE (an absolute path under a Storage Root is stored in its
root-relative form), so moving the Footage to another drive changes no row and
no Export Hash. A path under no Storage Root is stored as typed.

Footage is anything the Recorder filmed, or Imported Footage (a file CVM did not
film, copied in under raw-footage/imported/ by 'cvm footage import', which
prints the root-relative path to pass here). A Clip cut from
Imported Footage is an ordinary Clip with no Recording Session: its picture and
sound replace the author's for that stretch, and its Clip Origin is 'cli' too.

Immediate — no confirmation (agent-facing tool). Like every clip write it needs
its Video to be in the Draft (a Commit's is refused).

Examples:
  cvm footage transcribe raw-footage/take.mkv
  cvm clip add --branch rework --video vid_123 --source raw-footage/take.mkv --start 12.4 --end 40.0
  cvm clip add --branch rework --video vid_123 --source /mnt/d/raw-footage/take.mkv --start 5 --end 9 --before clip_def
  cvm clip add --branch rework --video vid_123 --source "$(cvm footage import ~/Downloads/interview.mp4 | jq -r .path)" --start 0 --end 30`;

export const DELETE_HELP = `Archive (soft-delete) a Clip.

Sets 'archived: true'. Archived clips are filtered out of 'clip list'/'clip get' BY DEFAULT (pass
--archived to either to see them again) and every other clip write (update/move/words) still
treats an archived clip as not-found. The row still exists in the database (unlike 'file delete',
which is a real unlink) — 'clip restore <id>' undoes this, unlike 'chapter delete's one-way archive.

Immediately, no confirmation prompt (this is an agent-facing tool). Only its ClipWebLinks cascade
on delete at the database level; nothing else references a Clip by foreign key, so deleting one
does not orphan any Chapter.

Examples:
  cvm clip delete --branch rework clip_abc
  cvm clip restore clip_abc   # undo`;

export const RESTORE_HELP = `Restore an archived (soft-deleted) Clip back to active. Undoes 'clip delete'.

Sets 'archived: false'. Idempotent: restoring a clip that is already active is a harmless no-op
success, not an error — only an id matching NO row at all (active or archived) is a not-found
(exit 2). This is what makes a Clip's archive a REVIEW SURFACE rather than a one-way trapdoor like
most other archived nouns ('chapter delete' has no restore, for contrast): find a wrongly-deleted
clip with 'clip list --archived' / 'clip get --archived', then bring it back here.

Immediately, no confirmation prompt (this is an agent-facing tool). Like every clip write it needs
its Video to be in the Draft (a Commit's is refused).

Examples:
  cvm clip restore clip_abc
  # Find archived clips on a video first:
  cvm clip list --video vid_123 --archived | jq 'select(.archived) | .id'`;

export const LIST_HELP = `List Clips on a Video, in timeline order.

Requires --video <videoId>: the parent Video whose clips to source. Derived from the Video's
clip set (getVideoWithClipsById), already ordered by the shared clip/chapter 'order' key, so the
output reflects the recorded timeline. Output is NDJSON — one compact clip object per line; an
empty video prints nothing and exits 0. An unknown video id is a not-found error (exit 2).

Defaults to ACTIVE clips only. Pass --archived to include archived (soft-deleted) clips too,
interleaved in their original timeline position rather than off in a separate list — this is the
review surface for "was this clip wrongly deleted?": each row's 'archived' field says which.

Each line is identity-rich (id, videoId, order, text) so an agent can map content to ids in one
call, then drill in with 'clip get'.

Examples:
  cvm clip list --video vid_123
  cvm clip list --video vid_123 --archived | jq 'select(.archived)'
  cvm clip list --video vid_123 | jq -r '.text'
  cvm clip list --video vid_123 | jq 'select(.transcriptionStatus!="done") | .id'`;

export const GET_HELP = `Fetch one or more Clips by id. Variadic: 'clip get <id> [<id> ...]'.

Backed by the native multi-id getter (getClipsByIds), so many ids resolve in a single query.
Defaults to ACTIVE clips only — an archived id is a not-found (exit 2) unless --archived opts into
seeing it too (safe to combine active and archived ids in one call with the flag set).

Output contract:
  - one id, found     -> a single pretty-printed JSON object (exit 0)
  - one id, missing   -> NotFoundError on stderr, exit 2
  - many ids          -> NDJSON of the FOUND clips on stdout; if any id is missing, those ids are
                         reported on stderr and the process exits 2 (stdout stays pure data)

Args are ids ONLY (never names/paths). Find ids first with 'clip list --video <id>' or 'video tree'.

Examples:
  cvm clip get clip_abc
  cvm clip get --archived clip_abc
  cvm clip get clip_abc clip_def clip_ghi
  cvm clip get clip_abc | jq '{id, text, start: .sourceStartTime, end: .sourceEndTime}'`;

export const SPLIT_HELP = `Split a Clip into two adjacent Clips, in the same Video and place.

  cvm clip split --at 15.3 clip_abc       # at source second 15.3
  cvm clip split --at word:12 clip_abc    # the right side starts at Transcript Word 12

--at <seconds>: a moment on the clip's SOURCE clock (the seconds of sourceStartTime/sourceEndTime,
what 'clip update --start/--end' take), strictly inside the clip. A moment inside a Transcript Word
snaps to that word's nearer edge; one in the silence between two words stays put. A clip with no
words is cut where asked.
--at word:<n>: cut midway through the silence before word n (0-based, the order 'clip words'
prints), n from 1 to (words - 1).

The original clip keeps its id and becomes the LEFT side; a new clip after it is the RIGHT side.
Each must be at least ${MINIMUM_CLIP_LENGTH_SECONDS}s long. What each side keeps:
  - Layers: copied to both. A Footage Layer of a file keeps showing the same Footage at the same
    moment; a span goes to the side(s) it covers, trimmed at the cut. A side left with no Layer is
    refused.
  - Overlays anchored at or after the cut move to the right side, at the same moment of footage.
  - Transcript Words and text are split at the cut word, each word to one side; with no words the
    text is shared out by letter count.
  - Agent Session Entries at or after the cut move right; Clip Web Links go to both. The Pause goes
    right; Recording Session, scene, Scene Override, Clip Zoom and Clip Origin go to both.

Prints both clips (NDJSON, left then right). A refused split (exit 3) writes nothing.`;

export const WORDS_HELP = `A Clip's Transcript Words — the per-word timing of its spoken audio.

One NDJSON object per word, in spoken order:

  { "start": 1.2, "end": 1.5, "text": "overlay" }

'start'/'end' are seconds CLIP-RELATIVE: 0 is the clip's own start, NOT an
offset into the source footage file and NOT a position in the Video's finished
timeline. They survive the source footage being re-recorded or moved, because
they are stored on the clip itself.

Words are written by transcribing the clip (the editor's transcribe action) or,
for a clip cut with 'clip add', by slicing '<source>'s cached footage transcript.
A clip that has never been transcribed simply HAS no words: that prints nothing
and exits 0 — it is an ordinary state, not an error. Clips transcribed before
Transcript Words existed are in exactly that state and need a re-transcribe.

Read-only: no verb edits a single word. To fix a misheard word, edit the clip's
text with 'cvm clip edit-transcript', which rewrites its words to match.

Examples:
  cvm clip words clip_abc

  # When was "overlay" said in this clip?
  cvm clip words clip_abc | jq 'select(.text == "overlay")'`;

export const EDIT_TRANSCRIPT_HELP = `Edit Transcript: fix a misheard word in a Clip's text.

  cvm clip edit-transcript --find "Andrea Karpathy" --replace "Andrej Karpathy" clip_abc

Replaces every occurrence of --find (literal, case-sensitive) in the clip's 'text' with
--replace, and prints the updated clip. The same write as the editor's Edit Transcript: the
clip's Transcript Words ('cvm clip words') are rewritten to match the new text. With the same
number of words, each word keeps its old start/end exactly (the usual fix: a misheard name). With
a different number, the old words' span is shared out by letter count. A clip with no words keeps
none. Footage, source times and transcriptionStatus are untouched.

A Short's captions are each clip's text timed by its words, and its Short Export Hash covers both,
so the Short is stale after this and its next render (or Posting Slot) draws the corrected text.

Refused with exit 3, writing nothing, when --find is empty or not in the clip's text. Not-found
(exit 2) for an unknown or archived clip. Like every clip write, the clip's Video must be in the Draft.`;
